import { closeSync, openSync, readSync } from 'node:fs'

// Discovery only needs session_meta, not the entire Codex rollout. The header
// can contain a large prompt. Stop at the first LF even on a resumed 100 MB file.
export function transcriptHeader(path: string): any {
  const fd = openSync(path, 'r')
  try {
    return readTranscriptHeader(fd)
  } finally {
    closeSync(fd)
  }
}

// A supervised reader must check the header on the very same descriptor
// as the samples, without reading past the witnessed prefix.
export function readTranscriptHeader(fd: number, end = Infinity): any {
  const chunks: Buffer[] = []
  const limit = Math.min(end, 1024 * 1024)
  for (let offset = 0; offset < limit;) {
    const buf = Buffer.allocUnsafe(Math.min(64 * 1024, limit - offset))
    const n = readSync(fd, buf, 0, buf.length, offset)
    if (!n) break
    const chunk = buf.subarray(0, n)
    const lf = chunk.indexOf(10)
    chunks.push(lf < 0 ? chunk : chunk.subarray(0, lf))
    if (lf >= 0) return JSON.parse(Buffer.concat(chunks).toString('utf8'))
    offset += n
  }
  if (end !== Infinity) throw Error('Incomplete rollout header')
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function timestamp(row: any): number {
  const t = row?.timestamp ?? row?.time ?? row?.payload?.timestamp
  return typeof t === 'string' ? Date.parse(t) : typeof t === 'number' ? t : NaN
}

// One per inbound watcher, never shared between peers. Snapshot EOF in the
// existing discovery stat pass, including files outside the mtime shortlist.
// No transcript contents are needed to fence a dormant session.
export class ActivityWindow {
  private offsets = new Map<string, { ino: number; size: number }>()
  private turns = new Map<string, Set<string>>()
  private seen = new Set<string>()
  private closedThrough = -Infinity
  constructor(readonly started: number) {}

  // A queued preview row must not reopen a segment after an answer. Keep
  // turn identity and the inbound fence: further work can share the turn.
  checkpoint(now: number) { this.closedThrough = now }

  remember(path: string, st: { ino: number; size: number }) {
    this.offsets.set(path, { ino: st.ino, size: st.size })
  }

  offset(path: string, ino: number, end: number): number {
    const saved = this.offsets.get(path)
    if (saved?.ino === ino && saved.size <= end) return saved.size
    // A newly visible path can be a moved/restored old transcript. Only a
    // genuinely fresh header justifies reading a large file from its start.
    const limit = 2 * 1024 * 1024
    if (end <= limit) return 0
    try {
      if (timestamp(transcriptHeader(path)) >= this.started) return 0
    } catch {}
    // The first fragment is not a complete record. Seek to a real boundary.
    const fd = openSync(path, 'r')
    try {
      const buf = Buffer.allocUnsafe(limit)
      const n = readSync(fd, buf, 0, limit, end - limit)
      const lf = buf.subarray(0, n).indexOf(10)
      return lf < 0 ? end : end - limit + lf + 1
    } finally {
      closeSync(fd)
    }
  }

  // Byte provenance and native clocks are complementary: bootstrap snapshots
  // and delayed old completions can be appended AFTER the byte fence.
  current(rt: string, path: string, row: any): boolean {
    const at = timestamp(row)
    if (!(at >= this.started) || at <= this.closedThrough) return false
    if (rt === 'opencode') {
      const start = row.properties?.part?.state?.time?.start
      return !(typeof start === 'number' && start < this.started)
    }
    if (rt !== 'codex') return true
    const p = row.payload
    const meta = p?.internal_chat_message_metadata_passthrough
    const turn = p?.turn_id ?? meta?.turn_id
    if (typeof p?.started_at_ms === 'number' && p.started_at_ms < this.started) return false
    if (typeof meta?.create_time === 'number' && meta.create_time * 1000 < this.started) return false
    if (typeof turn !== 'string') return true
    let turns = this.turns.get(path)
    if (row.type === 'turn_context' || (row.type === 'event_msg' && p.type === 'task_started')) {
      if (!turns) this.turns.set(path, turns = new Set())
      turns.add(turn)
    }
    return !turns || turns.has(turn)
  }

  // Reopening or replacing a file can replay rows already shown this turn.
  first(rt: string, path: string, row: any): boolean {
    const p = row.payload
    const id = rt === 'codex' ? p?.item?.id ?? p?.call_id ?? p?.id :
      rt === 'opencode' ? row.properties?.part?.id : row.uuid
    if (typeof id !== 'string' || !id) return true
    const key = rt === 'codex' ? [path, p.type, p.turn_id, id].join('\0') : rt + '\0' + id
    if (this.seen.has(key)) return false
    this.seen.add(key)
    return true
  }
}
