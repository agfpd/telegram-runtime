import { randomBytes, randomUUID } from 'crypto'
import { createConnection, createServer, type Server } from 'node:net'
import { type Stats, chmodSync, linkSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs'
import { join } from 'path'

export function assessmentDir(root: string): string {
  return join(root, 'state', 'iapeer', 'assessment-v1')
}

export function assessmentEnabled(dir: string): boolean {
  try {
    const config = JSON.parse(readFileSync(join(dir, 'enabled.json'), 'utf8'))
    return config.v === 1 && config.enabled === true
  } catch {
    return false
  }
}

function timestamp(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0
}

// There is no conditional unlink(2). Recheck the probed inode before
// moving it and again in quarantine, including on graceful shutdown.
function retireSocket(path: string, old: Stats): boolean {
  const same = (cur: Stats) =>
    cur.isSocket() && cur.uid === old.uid && cur.dev === old.dev && cur.ino === old.ino &&
    cur.birthtimeMs === old.birthtimeMs
  if (!same(lstatSync(path))) return false
  const retired = path + '.' + randomUUID()
  renameSync(path, retired)
  if (!same(lstatSync(retired))) {
    // Restore without clobbering another arrival. Even if link fails,
    // the displaced inode survives under its unique quarantine name.
    linkSync(retired, path)
    return false
  }
  unlinkSync(retired)
  return true
}

// One instance for the whole bridge, not one per bot/generation. The network
// boundary sees the entire batch before grammY awaits even its first handler.
export class AssessmentIngress {
  private readonly file: string
  private readonly byPeer = new Map<string, number>()
  // Persist the observation time, never the message. An empty poll cannot
  // erase an owner update whose directory lookup failed.
  private readonly pending = new Map<string, number>()
  private readonly observed = new Map<string, number>()
  private readonly cycles = new Map<string, number>()
  private lastUserMs = 0
  private healthySinceMs = 0
  private updatedMs = 0
  private timer?: ReturnType<typeof setInterval>
  private expiry?: ReturnType<typeof setTimeout>
  private stopped = false
  private server?: Server
  private probing = false
  private bound?: Stats

  constructor(
    private dir: string,
    private bots: ReadonlySet<string>,
    private owner: string,
    private resolve: (bot: string) => string | null | undefined,
    private now = Date.now,
  ) {
    this.file = join(dir, 'ingress', 'telegram.json')
    try {
      const old = JSON.parse(readFileSync(this.file, 'utf8'))
      if (old.v === 1 && old.source === 'telegram') {
        this.lastUserMs = timestamp(old.lastUserMs)
        for (const [bot, ms] of Object.entries(old.pendingByBot ?? {})) {
          if (timestamp(ms)) this.pending.set(bot, timestamp(ms))
          this.lastUserMs = Math.max(this.lastUserMs, timestamp(ms))
        }
        for (const [peer, ms] of Object.entries(old.byPeer ?? {})) {
          if (timestamp(ms)) this.byPeer.set(peer, timestamp(ms))
          this.lastUserMs = Math.max(this.lastUserMs, timestamp(ms))
        }
      }
    } catch {
      /* New or unreadable snapshot: never inherit health. */
    }
    if (!assessmentEnabled(dir)) {
      this.stopped = true
      return
    }
    this.timer = setInterval(() => {
      this.tick()
      this.listen()
    }, 15_000)
    this.timer.unref()
    this.tick()
    this.listen()
  }

  stop(): void {
    if (this.stopped) return
    this.stopped = true
    try {
      if (this.bound) retireSocket(join(this.dir, 'telegram.sock'), this.bound)
    } catch { /* Missing or displaced endpoint. */ }
    try {
      this.server?.close()
    } catch {}
    clearInterval(this.timer)
    clearTimeout(this.expiry)
    this.cycles.clear()
    this.healthySinceMs = 0
    this.publish(this.now())
  }

  // null means observation was interrupted, not a successful empty poll.
  tick(bot?: string, updates?: unknown[] | null): void {
    if (this.stopped) return
    const now = this.now()
    const ownerInput = updates?.some((u: any) => {
      const entry = u?.message ?? u?.callback_query ?? u?.edited_message
      return entry?.from?.id != null && String(entry.from.id) === this.owner
    })
    if (ownerInput) this.lastUserMs = Math.max(now, this.lastUserMs)
    if (!assessmentEnabled(this.dir)) return this.stop()
    this.expire(now)
    if (bot && this.bots.has(bot)) {
      // Require a drained poll, not merely a successful page. No assumptions
      // about page size, nor changes to grammY offsets, retries or handlers.
      if (updates?.length === 0) this.cycles.set(bot, now)
      else {
        this.cycles.delete(bot)
        this.healthySinceMs = 0
      }
      if (ownerInput) {
        this.observed.set(bot, now)
        this.pending.set(bot, Math.max(this.pending.get(bot) ?? 0, now))
        this.publish(now)
      }
      const at = this.pending.get(bot)
      if (at && updates) {
        try {
          const peer = this.resolve(bot)
          // null = explicitly service-only; undefined = unknown binding.
          if (peer === null) this.pending.delete(bot)
          else if (peer) {
            this.byPeer.set(peer, Math.max(this.byPeer.get(peer) ?? 0, at))
            this.pending.delete(bot)
          }
        } catch { /* Retry on the next successful poll. */ }
      }
    }
    // A permanently unmapped agent bot cannot
    // be attributed. Only actual owner input, never a gap, starts this hold.
    for (const [key, at] of this.pending) {
      if (now - at >= 4 * 60 * 60_000) this.pending.delete(key)
    }
    if (this.pending.size || !this.bots.size || this.cycles.size !== this.bots.size) this.healthySinceMs = 0
    else this.healthySinceMs ||= now
    this.publish(now)
    // A long STT handler can stall the next poll without any network error.
    clearTimeout(this.expiry)
    if (this.cycles.size) {
      const next = Math.min(...this.cycles.values()) + 45_001
      this.expiry = setTimeout(() => this.tick(), Math.max(1, next - this.now()))
      this.expiry.unref()
    }
  }

  // The directory can change between the batch and a later message handler.
  // Account for the actual route too, using the original observation time.
  routed(bot: string, peer: string): void {
    const at = this.observed.get(bot)
    if (this.stopped || !at || at <= (this.byPeer.get(peer) ?? 0)) return
    this.byPeer.set(peer, at)
    this.publish(this.now())
  }

  private expire(now: number): void {
    if (now < this.updatedMs || now - this.updatedMs > 45_000) this.cycles.clear()
    for (const [key, at] of this.cycles) {
      if (now - at > 45_000) this.cycles.delete(key)
    }
    if (this.cycles.size !== this.bots.size) this.healthySinceMs = 0
  }

  private snapshot(updatedMs: number) {
    return {
      v: 1,
      source: 'telegram',
      updatedMs,
      healthySinceMs: this.healthySinceMs,
      lastUserMs: this.lastUserMs,
      byPeer: Object.fromEntries(this.byPeer),
    }
  }

  // A fresh file alone cannot prove silence after a failed write/unlink.
  // Single writer: runCommand already holds every bot lock. No request may
  // refresh the durable heartbeat, restore health or read a snapshot from disk.
  private listen(): void {
    if (this.server || this.probing || this.stopped) return
    const path = join(this.dir, 'telegram.sock')
    const unavailable = () => {
      process.stderr.write('telegram-runtime: assessment live probe unavailable\n')
    }
    if (Buffer.byteLength(path) >= 104) return unavailable()
    try {
      try {
        const old = lstatSync(path)
        if (!old.isSocket() || old.uid !== process.getuid?.()) return unavailable()
        // Only remove an abandoned endpoint, never a live writer or a
        // replacement that appeared while the probe was in flight.
        const probe = createConnection(path)
        this.probing = true
        let inconclusive = false
        const leaveAlone = () => {
          inconclusive = true
          probe.destroy()
        }
        probe.setTimeout(1000, leaveAlone)
        probe.once('connect', leaveAlone)
        probe.once('close', () => {
          this.probing = false
        })
        probe.once('error', (err: NodeJS.ErrnoException) => {
          // Bun on macOS reports ENOENT on connect to a socket left by SIGKILL.
          // An absent path is not evidence: require the very same owned socket.
          if (this.stopped || inconclusive || (err.code !== 'ECONNREFUSED' && err.code !== 'ENOENT')) return
          try {
            if (!retireSocket(path, old)) return
            this.probing = false
            this.listen()
          } catch {
            unavailable()
          }
        })
        return
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return unavailable()
      }
      let ready = false
      const server = createServer((socket) => {
        socket.on('error', () => socket.destroy())
        if (!ready || this.stopped) return socket.destroy()
        socket.setTimeout(1000, () => socket.destroy())
        let input = ''
        socket.setEncoding('utf8')
        socket.on('data', (chunk) => {
          input += chunk
          if (input.length > 256) return socket.destroy()
          const end = input.indexOf('\n')
          if (end < 0) return
          socket.pause()
          try {
            const req = JSON.parse(input.slice(0, end))
            if (
              this.stopped ||
              end !== input.length - 1 ||
              req.v !== 1 ||
              typeof req.nonce !== 'string' ||
              !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(req.nonce)
            )
              return socket.destroy()
            if (!assessmentEnabled(this.dir)) {
              this.stop()
              return socket.destroy()
            }
            const now = this.now()
            this.expire(now)
            socket.end(JSON.stringify({ ...this.snapshot(now), nonce: req.nonce }) + '\n')
          } catch {
            socket.destroy()
          }
        })
      })
      this.server = server
      server.on('error', () => {
        this.server = undefined
        unavailable()
      })
      const mask = process.umask(0o177)
      try {
        // Bun unlinks the original listen path on close even if its inode
        // was replaced. Bind a private name no longer than telegram.sock,
        // then publish without overwriting a concurrent listener.
        const staging = join(this.dir, '.' + randomBytes(9).toString('base64url'))
        server.listen(staging, () => {
          if (this.stopped) return
          try {
            chmodSync(staging, 0o600)
            const bound = lstatSync(staging)
            linkSync(staging, path)
            this.bound = bound
            unlinkSync(staging)
            ready = true
          } catch {
            server.close()
            this.server = undefined
            unavailable()
          }
        })
        server.unref()
      } finally {
        process.umask(mask)
      }
    } catch {
      this.server = undefined
      unavailable()
    }
  }

  private publish(updatedMs: number): void {
    const tmp = this.file + '.' + randomUUID()
    try {
      mkdirSync(join(this.dir, 'ingress'), { recursive: true, mode: 0o700 })
      const state = { ...this.snapshot(updatedMs), pendingByBot: this.pending.size ? Object.fromEntries(this.pending) : undefined }
      writeFileSync(tmp, JSON.stringify(state), { flag: 'wx', mode: 0o600 })
      renameSync(tmp, this.file)
      this.updatedMs = updatedMs
    } catch {
      this.cycles.clear()
      this.healthySinceMs = 0
      try {
        unlinkSync(tmp)
      } catch {}
      try {
        unlinkSync(this.file)
      } catch {}
    }
  }
}
