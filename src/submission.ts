import { Database } from 'bun:sqlite'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'

type Result = { code: number | string | null; stdout: string }
type Command = (args: string[]) => Promise<Result>
type Log = (event: string, fields: Record<string, unknown>) => void
export type Input = {
  source: string; updateId: number; bot: string; target: string; message: string; attachment?: string
}
type Row = {
  id: string; bot: string; target: string; message: string; name: string | null; data: Uint8Array | null
  phase: string; failures: number
}
type Hooks = {
  log: Log
  watch: (bot: string, target: string, message: string, runtime: Promise<string | undefined>) => void
  warn: (bot: string, id: string, phase: string) => void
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
  if (out.code === 3 && r.state === 'conflict') return 'conflict'
  if (out.code === 2 && r.state === 'not-accepted') {
    if (!submitting && r.reason === 'unknown-id') return 'missing'
    if (submitting && ['invalid-input', 'invalid-target', 'attachment-invalid'].includes(r.reason)) return 'rejected'
  }
  return 'unknown'
}

const delay = (n: number) => Math.min(30000, 1000 * 2 ** Math.min(n, 5))

/** One owner, one writer (the runtime already holds all bot locks). The
 * committed payload IS the spool, including bytes, not a reference to inbox.
 * A terminal row stays as a source tombstone across lost Telegram ACKs. */
export class Submissions {
  private db: Database
  private active = new Map<string, (rt?: string) => void>()
  private busy = false
  private retryAt = 0
  private timer?: ReturnType<typeof setInterval>

  constructor(private dir: string, private command: Command, private hooks: Hooks,
    readonly frozen = false) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    // Leftovers from SIGKILL only. Never rewrite a file a surviving CLI
    // might still have open; every new attempt gets a fresh directory.
    rmSync(join(dir, 'scratch'), { recursive: true, force: true })
    const path = join(dir, 'queue.sqlite')
    this.db = new Database(path, { create: true, readwrite: true })
    chmodSync(path, 0o600)
    this.db.exec(`
      PRAGMA busy_timeout=2000;
      PRAGMA synchronous=FULL;
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS inputs (
        seq INTEGER PRIMARY KEY, source TEXT UNIQUE NOT NULL, updateId INTEGER NOT NULL,
        id TEXT UNIQUE NOT NULL, bot TEXT NOT NULL, target TEXT NOT NULL, phase TEXT NOT NULL,
        message TEXT, name TEXT, data BLOB, due INTEGER DEFAULT 0, failures INTEGER DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS pending ON inputs(target,seq)
        WHERE phase NOT IN ('delivered','cancelled','legacy','rejected','conflict');
    `)
  }

  static async open(dir: string, mode: string | undefined, command: Command, hooks: Hooks) {
    // No probe or new CLI on an unconfigured, pre-v1 installation.
    if ((!mode || mode === '0') && !statSync(dir, { throwIfNoEntry: false })) return
    if (mode && !['0', '1', 'legacy-new-only'].includes(mode)) throw Error('invalid TELEGRAM_SUBMISSION')
    const q = new Submissions(dir, command, hooks, mode === 'legacy-new-only')
    if (q.frozen) {
      hooks.log('submission.frozen', {})
      return q
    }
    const version = q.db.query<{ user_version: number }, []>('PRAGMA user_version').get()?.user_version
    if (version !== 0 && version !== 1) throw Error('unsupported submissions schema')
    if (version === 0) {
      for (let n = 0; ; n++) {
        const out = await command(['submission', '--protocol'])
        const r = parse(out)
        if (out.code === 0 && r?.version === 1 && r.ready === true) break
        hooks.log('submission.wait-protocol', { attempt: n + 1 })
        await Bun.sleep(delay(n))
      }
      q.db.exec('PRAGMA user_version=1')
    }
    hooks.log('submission.enabled', {})
    return q
  }

  seen(source: string) {
    return !!this.db.query('SELECT 1 FROM inputs WHERE source=?').get(source)
  }

  save(input: Input) {
    const { source, updateId, bot, target, message, attachment } = input
    const id = randomUUID()
    const file = !this.frozen && attachment
    const result = this.db.query(`INSERT INTO inputs(source,updateId,id,bot,target,phase,message,name,data)
      VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(source) DO NOTHING`).run(
      source, updateId, id, bot, target, this.frozen ? 'legacy' : 'pending',
      this.frozen ? null : message, file ? basename(file) : null, file ? readFileSync(file) : null)
    if (result.changes) this.hooks.log('submission.saved', { id, target, updateId, legacy: this.frozen })
    return result.changes > 0
  }

  start() {
    if (this.frozen) return
    this.timer = setInterval(() => void this.tick(), 250)
    void this.tick()
  }

  close() {
    clearInterval(this.timer)
    this.db.close()
  }

  async tick(now = Date.now()) {
    if (this.busy || this.frozen || now < this.retryAt) return
    this.busy = true
    try {
      // A slow/reviewing peer must not block other dialogs. Only its oldest
      // unresolved input may advance, including while that input is in backoff.
      const row = this.db.query<Row, [number]>(`SELECT id,bot,target,message,name,phase,failures,
        CASE WHEN phase='pending' THEN data END AS data FROM inputs WHERE seq IN (
        SELECT min(seq) FROM inputs WHERE phase NOT IN ('delivered','cancelled','legacy','rejected','conflict')
        GROUP BY target
      ) AND due<=? ORDER BY due,seq LIMIT 1`).get(now)
      if (row) await this.advance(row)
    } catch {
      this.retryAt = Date.now() + 5000
      this.hooks.log('submission.worker-error', {})
    } finally {
      this.busy = false
    }
  }

  private async submit(row: Row) {
    const scratch = resolve(this.dir, 'scratch')
    mkdirSync(scratch, { recursive: true, mode: 0o700 })
    const dir = mkdtempSync(join(scratch, 'attempt-'))
    const text = join(dir, '.message')
    const args = ['submit', row.target, '--request-id', row.id, '--message-file', text]
    try {
      writeFileSync(text, row.message, { mode: 0o600 })
      if (row.name && row.data) {
        const file = join(dir, row.name)
        writeFileSync(file, row.data, { mode: 0o600 })
        args.push('--attachment', file)
      }
      // A crash after spawn is indistinguishable from a lost reply. Query first.
      this.db.query("UPDATE inputs SET phase='uncertain' WHERE id=?").run(row.id)
      return await this.command(args)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  private async advance(row: Row) {
    const { id, phase, target, bot } = row
    const submitting = phase === 'pending'
    if (phase !== 'review' && !this.active.has(id)) {
      const delivery = new Promise<string | undefined>(resolve => this.active.set(id, resolve))
      this.hooks.watch(bot, target, row.message, delivery)
    }
    const result = submitting ? await this.submit(row) : await this.command(['submission', id])
    const state = classify(result, id, submitting)
    // Never regress an acknowledged id to a fresh submit, even on DB loss.
    let next = state
    if (state === 'unknown') next = submitting ? 'uncertain' : phase
    if (state === 'missing') next = phase === 'uncertain' ? 'pending' : phase
    const done = ['delivered', 'cancelled', 'rejected', 'conflict'].includes(next)
    // Preserve failed inputs for operator inspection. Never turn them into
    // new submissions. Delivered/cancelled need only the source tombstone.
    const clear = next === 'delivered' || next === 'cancelled'
    const problem = state === 'unknown' || state === 'missing'
    const failures = problem ? row.failures + 1 : 0
    const wait = next === 'review' ? 30000 : problem ? delay(row.failures) : 1000
    this.db.query(`UPDATE inputs SET phase=?,due=?,failures=?,
      message=CASE WHEN ? THEN NULL ELSE message END,
      data=CASE WHEN ? THEN NULL ELSE data END WHERE id=?`)
      .run(next, Date.now() + wait, failures, +clear, +clear, id)
    if (state !== phase) this.hooks.log('submission.result', { id, target, state, next, failures })
    if (done || next === 'review') {
      const rt = parse(result)?.runtime
      this.active.get(id)?.(next === 'delivered' && typeof rt === 'string' ? rt : undefined)
      this.active.delete(id)
    }
    if ((next !== phase && ['review', 'conflict', 'cancelled', 'rejected'].includes(next)) ||
        failures === 5) this.hooks.warn(bot, id, problem ? 'unknown' : next)
  }
}
