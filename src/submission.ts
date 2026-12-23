import { Capacity, DB_PAGES, ExpiredSource, MEDIA_MAX, Oversized, openStorage, purgeable, sourceKey, terminal } from './queueStorage.ts'
import type { Database } from 'bun:sqlite'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'

type Result = { code: number | string | null; stdout: string }
type Command = (args: string[]) => Promise<Result>
type Log = (event: string, fields: Record<string, unknown>) => void
export type Input = {
  source: string; updateId: number; bot: string; target: string; message: string; attachment?: string
}
type Row = {
  seq: number; serial: number | null; id: string; bot: string; target: string; message: string; name: string | null; data: Uint8Array | null
  phase: string; failures: number; source: string
}
type Hooks = {
  log: Log
  watch: (bot: string, target: string, message: string, runtime: Promise<string | undefined>) => void
  warn: (bot: string, id: string, phase: string, source?: string) => void
}

export function submissionCommand(bin: string, cwd: string, env: NodeJS.ProcessEnv): Command {
  return args => new Promise(resolve => {
    execFile(bin, args, { cwd, env, timeout: 15000, killSignal: 'SIGKILL', maxBuffer: 65536 },
      (err, stdout) => resolve({ code: err ? err.code ?? null : 0, stdout }))
  })
}

function parse(out: Result) {
  try {
    const value = JSON.parse(out.stdout)
    if (value && typeof value === 'object') return value
  } catch {}
}

export function classify(out: Result, id: string, submitting: boolean): string {
  const r = parse(out)
  if (r?.requestId !== id) return 'unknown'
  if (out.code === 0 && ['queued', 'sending', 'delivered', 'review', 'cancelled'].includes(r.state)) return r.state
  if (out.code === 4 && r.state === 'expired') return 'expired'
  if (out.code === 5 && r.state === 'retryable') return 'capacity'
  if (out.code === 6 && r.state === 'blocked') return 'blocked'
  if (out.code === 3 && r.state === 'conflict') return 'conflict'
  if (out.code === 2 && r.state === 'not-accepted') {
    if (!submitting && r.reason === 'unknown-id') return 'missing'
    if (['invalid-input', 'invalid-target', 'attachment-invalid'].includes(r.reason)) return 'rejected'
  }
  return 'unknown'
}

const delay = (n: number) => Math.min(30000, 1000 * 2 ** Math.min(n, 5))

class Rotating extends Capacity {}

type Control = { issued: number; accepted: number; blocked: string | null }
type Lane = 'admit' | 'status' | 'release'
const lanes: Lane[] = ['admit', 'status', 'release']
const finished = ['delivered', 'cancelled', 'rejected']

// One writer behind the global bot locks. No SQLite transaction spans
// a network wait. Only one unconfirmed serial and one dispatch directory.
export class Submissions {
  private db: Database
  private active = new Map<number, (rt?: string) => void>()
  private busy = false
  private staging = Promise.resolve()
  private errors = 0
  private lane = 0
  private timer?: ReturnType<typeof setInterval>
  private readonly reserve: number
  private readonly dispatch: string
  readonly ingest: string

  private constructor(dir: string, private command: Command, private hooks: Hooks,
    private storeId: string, max: number, migrate: boolean, private pages: number) {
    this.db = openStorage(dir, pages, migrate, storeId, max)
    this.reserve = Math.min(2048, Math.floor(pages / 4))
    this.dispatch = resolve(dir, 'dispatch')
    this.ingest = resolve(dir, 'ingest')
  }

  static async open(dir: string, mode: string | undefined, command: Command, hooks: Hooks, pages = DB_PAGES) {
    if ((!mode || mode === '0') && !existsSync(dir)) return
    if (mode && !['0','1','2'].includes(mode)) throw Error('unsupported TELEGRAM_SUBMISSION; no legacy bypass')
    const out = await command(['submission', '--protocol'])
    const r = parse(out)
    if (out.code !== 0 || r?.version !== 2 || typeof r.ready !== 'boolean' ||
        typeof r.storeId !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(r.storeId) ||
        !Number.isSafeInteger(r.maxAccepted) || r.maxAccepted < 0)
      throw Error('Telegram requires an authorized v2 core; polling disabled')
    // A paused worker can still report status and receive releases. Only
    // the first switch requires readiness and explicit operator consent.
    const q = new Submissions(dir, command, hooks, r.storeId, r.maxAccepted, mode === '2' && r.ready, pages)
    hooks.log('submission.enabled', { version: 2, pages })
    return q
  }

  private control() { return this.db.query<Control, []>('SELECT * FROM control').get()! }

  // Exact rows win even when a later message in this chat expired first.
  seen(source: string) {
    if (this.db.query('SELECT 1 FROM jobs WHERE source=?').get(source)) return true
    const { scope, messageId } = sourceKey(source)
    if (this.db.query('SELECT 1 FROM boundary WHERE scope=? AND high>=?').get(scope, messageId))
      throw new ExpiredSource()
    if (this.control().blocked) throw Error('submission blocked')
    return false
  }

  async stage<T>(fn: () => Promise<T>) {
    const previous = this.staging
    const slot = Promise.withResolvers<void>()
    this.staging = slot.promise
    await previous
    try {
      rmSync(this.ingest, { recursive: true, force: true })
      mkdirSync(this.ingest, { recursive: true, mode: 0o700 })
      return await fn()
    } finally {
      slot.resolve()
      rmSync(this.ingest, { recursive: true, force: true })
    }
  }

  private used() {
    return this.db.query<{ n:number },[]>('SELECT page_count-freelist_count AS n FROM pragma_page_count,pragma_freelist_count').get()!.n
  }

  private evict() {
    return this.db.transaction(() => {
      const rows = this.db.query<{seq:number;source:string},[]>(`SELECT seq,source FROM jobs WHERE ${purgeable} ORDER BY completed,seq LIMIT 256`).all()
      for (const row of rows) {
        const { scope, messageId } = sourceKey(row.source)
        this.db.query(`INSERT INTO boundary VALUES (?,?) ON CONFLICT(scope)
          DO UPDATE SET high=max(high,excluded.high)`).run(scope, messageId)
        this.db.query('DELETE FROM jobs WHERE seq=?').run(row.seq)
      }
      return rows.length
    }).immediate()
  }

  // Do not download again just to reclaim the next batch. Each batch
  // commits its fences and victims together and yields to other bots.
  async commit(input: Input) {
    for (;;) {
      try { return this.save(input) }
      catch (err) {
        if (!(err instanceof Rotating)) throw err
        await Bun.sleep(1)
      }
    }
  }

  save(input: Input) {
    const { source, updateId, bot, target, message, attachment } = input
    if (this.seen(source)) return false
    const name = attachment ? basename(attachment) : null
    if (message.length > 16000 || (attachment && (statSync(attachment).size > MEDIA_MAX ||
        name === '.message' || /[\r\n]/.test(name!)))) throw new Oversized()
    const data = attachment ? readFileSync(attachment) : null
    const size = (data?.length ?? 0) + Buffer.byteLength(message)
    if (size > (this.pages - this.reserve - 32) * 4000) throw new Oversized()
    // Bound future b-tree splits for every protected row; bodies are
    // immutable and separate, so transitions never rewrite a large blob.
    const count = this.db.query<{n:number},[]>('SELECT count(*) AS n FROM jobs WHERE released=0').get()!.n
    if (count >= Math.floor(this.reserve / 16)) throw new Capacity()
    const id = randomUUID()
    const insert = this.db.transaction(() => {
      this.db.query('INSERT OR IGNORE INTO boundary VALUES (?,0)').run(sourceKey(source).scope)
      const { lastInsertRowid } = this.db.query(`INSERT INTO jobs(source,updateId,id,bot,target,phase,released)
        VALUES (?,?,?,?,?,'pending',0)`).run(source,updateId,id,bot,target)
      this.db.query('INSERT INTO payload VALUES (?,?,?,?)').run(lastInsertRowid,message,name,data)
      if (this.used() > this.pages - this.reserve) throw new Capacity()
    })
    // Check projected size before writing any overflow pages. Bounded work
    // per handler; if still full it retries without raising the poll offset.
    const pressure = () => this.used() + Math.ceil(size / 4088) + 4 > this.pages - this.reserve
    if (pressure()) {
      const removed = this.evict()
      if (pressure()) throw removed ? new Rotating() : new Capacity()
    }
    try { insert.immediate() } catch (e) {
      if (e instanceof Capacity || (e as any)?.code === 'SQLITE_FULL') this.evict()
      throw e
    }
    this.hooks.log('submission.saved', { id, target, updateId })
    return true
  }

  start() {
    this.timer = setInterval(() => void this.tick(), 250)
    void this.tick()
  }

  close() { clearInterval(this.timer); this.db.close() }

  // Admission is strictly serial. Status and release can always run, even
  // while that serial is backing off on a full or unreachable core.
  // Review has already consumed its serial. Skip it ONLY for target
  // ordering; it retains its payload and status polling, never early release.
  private pick(lane: Lane, now: number, state: Control) {
    const filter = lane === 'release' ? `phase IN (${terminal})`
      : lane === 'status' ? "phase IN ('queued','sending','review')"
      : state.issued !== state.accepted ? "serial=(SELECT issued FROM control)"
      : `serial IS NULL AND NOT EXISTS (SELECT 1 FROM jobs older WHERE older.released=0
           AND older.target=j.target AND older.seq<j.seq AND older.phase NOT IN (${terminal},'review'))`
    return this.db.query<Row,[number]>(`SELECT j.seq,serial,id,bot,target,phase,failures,source,p.message,p.name,
        CASE WHEN phase='pending' THEN p.data END AS data
      FROM jobs j LEFT JOIN payload p ON p.seq=j.seq
      WHERE j.released=0 AND due<=? AND ${filter} ORDER BY due,j.seq LIMIT 1`).get(now)
  }

  async tick(now = Date.now()) {
    if (this.busy) return
    this.busy = true
    let current: Row | undefined
    try {
      const state = this.control()
      if (state.blocked) return
      for (let i = 0; i < lanes.length; i++) {
        const lane = lanes[this.lane++ % lanes.length]
        const row = this.pick(lane, now, state)
        if (!row) continue
        current = row
        await this.advance(row, state, lane)
        this.errors = 0
        return
      }
    } catch {
      if (++this.errors === 1 || this.errors % 120 === 0) {
        this.hooks.log('submission.worker-error', { count: this.errors })
        if (current) this.hooks.warn(current.bot, current.id, 'unknown')
      }
    } finally { this.busy = false }
  }

  // Build before claiming, never reuse a path for a different UUID. A
  // child CLI can still be reading these files after its parent is killed.
  private files(row: Row) {
    const dir = join(this.dispatch, row.id)
    if (row.serial === null) rmSync(this.dispatch, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const file = (name: string, bytes: Uint8Array) => {
      const path = join(dir, name)
      if (!existsSync(path)) writeFileSync(path, bytes, { mode: 0o600, flag: 'wx' })
      else if (!readFileSync(path).equals(bytes)) throw Error('dispatch payload mismatch')
      return path
    }
    const args = ['--message-file', file('.message', Buffer.from(row.message))]
    if (row.name && row.data) args.push('--attachment', file(row.name, row.data))
    return args
  }

  private async advance(row: Row, state: Control, lane: Lane) {
    const { seq, phase, target, bot } = row
    const release = lane === 'release'
    const submitting = phase === 'pending'
    const n = row.serial ?? state.issued + 1
    if (!Number.isSafeInteger(n)) return this.block(row, row.id, 'sequence')
    const id = 'v2:' + n + ':' + row.id
    const args = submitting ? ['submit', target, '--request-id', id, ...this.files(row)]
      : ['submission', id, ...(release ? ['--release'] : [])]
    if (submitting) this.db.transaction(() => {
      this.db.query('UPDATE control SET issued=?').run(n)
      this.db.query("UPDATE jobs SET phase='uncertain',serial=? WHERE seq=?").run(n,seq)
    }).immediate()
    if (!release && phase !== 'review' && !this.active.has(seq)) {
      const delivery = new Promise<string | undefined>(resolve => this.active.set(seq, resolve))
      this.hooks.watch(bot, target, row.message, delivery)
    }
    const result = await this.command([...args,'--store-id',this.storeId])
    const status = classify(result, id, submitting)
    const released = release && (status === phase || status === 'expired')
    const retry = ['unknown','capacity','missing'].includes(status)
    if (['blocked','conflict'].includes(status) || (!released && status === 'expired') ||
        (status === 'missing' && phase !== 'uncertain') || (release && !released && !retry))
      return this.block(row, id, status)
    const next = release ? phase : status === 'missing' || (submitting && status === 'capacity') ? 'pending'
      : retry ? (submitting ? 'uncertain' : phase) : status
    const failures = retry ? Math.min(32, row.failures + 1) : 0
    const wait = retry ? delay(row.failures) : next === 'review' ? 30000 : finished.includes(next) ? 0 : 1000
    this.db.transaction(() => {
      if (!release && !retry && n > state.accepted)
        this.db.query('UPDATE control SET accepted=?').run(n)
      this.db.query('UPDATE jobs SET phase=?,due=?,failures=?,released=? WHERE seq=?')
        .run(next,Date.now()+wait,failures,+released,seq)
      if (!release && (next === 'delivered' || next === 'cancelled')) {
        this.db.exec('UPDATE control SET clock=clock+1')
        this.db.query('UPDATE jobs SET completed=(SELECT clock FROM control) WHERE seq=?').run(seq)
        this.db.query('DELETE FROM payload WHERE seq=?').run(seq)
      }
    }).immediate()
    if (!retry && !release && n > state.accepted) {
      // A cleanup error must not hide a committed warning/receipt. The
      // next allocation also removes this directory before writing.
      try { rmSync(this.dispatch, { recursive: true, force: true }) }
      catch { this.hooks.log('submission.cleanup-error', { seq }) }
    }
    if (status !== phase || release) this.hooks.log('submission.result', { id,target,status,next,failures,release,released })
    if (!release && (finished.includes(next) || next === 'review')) {
      const rt = parse(result)?.runtime
      this.active.get(seq)?.(next === 'delivered' && typeof rt === 'string' ? rt : undefined)
      this.active.delete(seq)
    }
    if ((!release && next !== phase && ['review','cancelled','rejected'].includes(next)) ||
        (status === 'capacity' && failures === 1) || failures === 5)
      this.hooks.warn(bot,id,retry ? status : next,row.source)
  }

  private block(row: Row, id: string, reason: string) {
    this.db.query('UPDATE control SET blocked=?').run(reason)
    for (const finish of this.active.values()) finish()
    this.active.clear()
    this.hooks.log('submission.blocked', { reason, seq: row.seq })
    this.hooks.warn(row.bot,id,'blocked')
  }
}
