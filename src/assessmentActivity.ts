import { closeSync, openSync, readFileSync, readSync, statSync } from 'fs'
import { basename, dirname, join } from 'path'

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const marker = new RegExp('^\\[iapeer assessment v1 id=(' + uuid + ')\\]\\n')
const validId = new RegExp('^' + uuid + '$')
export function assessmentId(text: unknown): string | null {
  return typeof text === 'string' ? (marker.exec(text)?.[1] ?? null) : null
}

type Row = Record<string, any>
type Origin = string | null // assessment UUID, or explicit real work

function textOf(content: unknown): string | undefined {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return
  // Do not synthesize the mandatory LF at a block boundary.
  const text = content.find((c) => c?.type === 'text' || c?.type === 'input_text')?.text
  return typeof text === 'string' ? text : undefined
}

// Bound to a single native transcript reader. Never applied to an IAP envelope,
// Telegram text, a tool argument or a tool result. Explicit ancestry beats the
// chronological fallback when a late assistant event crosses a real input.
export class AssessmentActivity {
  private current: Origin = null
  private boundaryAt = 0
  private origins = new Map<string, Origin>()
  private turn = ''
  private users = new Map<string, number>()
  private parts = new Map<string, Origin>()
  private parents = new Map<string, string>()
  private latestUserSeq = -1
  private session = ''

  constructor(
    private dir: string,
    private rt: string,
    private identity: string,
    private path: string,
  ) {
    if (rt === 'claude') this.session = basename(path, '.jsonl')
    if (rt === 'opencode') this.refreshOpenCodeSession()
  }

  // OpenCode reuses a journal across sessions. A fresh session must not
  // inherit the previous session's typing gate or chronological fallback.
  private refreshOpenCodeSession(): void {
    try {
      const state = JSON.parse(readFileSync(join(dirname(this.path), 'state.json'), 'utf8'))
      if (state.identity !== this.identity || !state.sessionID || state.sessionID === this.session) return
      this.session = state.sessionID
      this.current = null
      this.latestUserSeq = -1
      this.boundaryAt = 0
    } catch {}
  }

  // Seed the EOF bind without replaying gestures. Same byte fence as the tail.
  // Limit synchronous work on the shared bot event loop; OC may have just rotated.
  seed(end: number): number {
    const bytes = 1024 * 1024
    const scan = (path: string, size: number, headerOnly = false) => {
      const start = Math.max(0, size - bytes)
      const fd = openSync(path, 'r')
      try {
        const buf = Buffer.alloc(Math.min(size, bytes))
        const n = readSync(fd, buf, 0, buf.length, start)
        const lines = buf.toString('utf8', 0, n).split('\n')
        if (start) lines.shift()
        lines.pop()
        if (headerOnly) lines.splice(1)
        for (const line of lines) {
          try {
            this.hidden(JSON.parse(line))
          } catch {}
        }
        // Keep a torn final row for the next poll, including a split UUID.
        const last = buf.subarray(0, n).lastIndexOf(10)
        return last < 0 && start ? size : start + last + 1
      } finally {
        closeSync(fd)
      }
    }
    if (this.rt === 'opencode' && end < bytes) {
      try {
        scan(this.path + '.1', statSync(this.path + '.1').size)
      } catch {}
    }
    if (this.rt === 'codex' && end > bytes) {
      try {
        scan(this.path, bytes, true)
      } catch {}
    }
    try {
      return scan(this.path, end)
    } catch {
      return end
    }
  }

  // Pre-submit fence for a watcher left over from real traffic. Never infer
  // ownership from cwd, pane mtime, or merely the existence of an active file.
  silent(now = Date.now()): boolean {
    if (this.current) return true
    if (!this.session) return false
    try {
      const a = JSON.parse(readFileSync(join(this.dir, 'active', this.identity + '.json'), 'utf8'))
      return (
        a.v === 1 &&
        a.identity === this.identity &&
        a.sessionId === this.session &&
        typeof a.id === 'string' &&
        validId.test(a.id) &&
        ['night', 'before-sleep'].includes(a.source) &&
        Number.isSafeInteger(a.atMs) &&
        Number.isSafeInteger(a.expiresMs) &&
        a.atMs > this.boundaryAt &&
        a.atMs <= now &&
        now < a.expiresMs
      )
    } catch {
      return false
    }
  }

  private input(text: string, time: number): void {
    this.current = assessmentId(text)
    this.boundaryAt = Number.isFinite(time) ? time : Date.now()
  }

  hidden(row: Row): boolean {
    if (!row || typeof row !== 'object') return false
    if (this.rt === 'opencode') return this.openCode(row)
    if (this.rt === 'claude') {
      if (row.isSidechain || (row.sessionId && row.sessionId !== this.session)) return false
      const text =
        row.type === 'user' && !row.isMeta && !row.isCompactSummary
          ? textOf(row.message?.content)
          : row.type === 'attachment' && row.attachment?.type === 'queued_command'
            ? textOf(row.attachment.prompt)
            : undefined
      if (text) this.input(text, Date.parse(row.timestamp))
      const origin = !text && this.origins.has(row.parentUuid) ? this.origins.get(row.parentUuid)! : this.current
      if (row.uuid) this.origins.set(row.uuid, origin)
      return !!origin
    }
    const p = row.payload
    if (row.type === 'session_meta' && typeof p?.id === 'string') this.session = p.id
    if (row.type === 'event_msg' && p?.type === 'task_started') this.turn = p.turn_id ?? ''
    if (row.type === 'turn_context' && p?.turn_id) this.turn = p.turn_id
    const key = p?.turn_id ?? row.turn_id ?? this.turn
    const text =
      row.type === 'event_msg' && p?.type === 'user_message'
        ? p.message
        : row.type === 'event_msg' && p?.type === 'item_completed' && p.item?.type === 'UserMessage'
          ? textOf(p.item.content)
          : row.type === 'response_item' && p?.type === 'message' && p.role === 'user'
            ? textOf(p.content)
            : undefined
    if (typeof text === 'string' && text) {
      this.input(text, Date.parse(row.timestamp))
      if (key) {
        this.turn = key
        this.origins.set(key, this.current)
      }
    }
    return !!(key && this.origins.has(key) ? this.origins.get(key) : this.current)
  }

  // Snapshot replay may give us the tool before the assistant's parent or the
  // user text. Resolve explicit links across this batch first; advance the
  // chronological boundary only during the ordered pass below.
  indexOpenCodeBatch(lines: string[]): void {
    if (!lines.length) return
    this.refreshOpenCodeSession()
    for (const line of lines) {
      if (!line.includes('message.updated') && !line.includes('message.part.updated')) continue
      try {
        this.openCode(JSON.parse(line), true)
      } catch {}
    }
  }

  private openCode(row: Row, indexOnly = false): boolean {
    if (row.schema !== 1 || row.identity !== this.identity || !row.sessionID) return false
    const info = row.type === 'message.updated' ? row.properties?.info : null
    const part = row.type === 'message.part.updated' ? row.properties?.part : null
    const id = info?.id ?? part?.messageID
    if (!id) return false
    const prefix = JSON.stringify([row.sessionID, row.launchID]) + ':'
    const key = prefix + id
    if (info?.role === 'assistant' && info.parentID) this.parents.set(key, prefix + info.parentID)
    if (info?.role === 'user' && !this.users.has(key)) this.users.set(key, row.seq)
    // User info and text part can arrive in either order. Never interpret
    // assistant text as a command, or a repeated snapshot as a new boundary.
    if (part?.type === 'text' && part.text && !this.parts.has(key)) this.parts.set(key, assessmentId(part.text))
    if (this.users.has(key) && this.parts.has(key)) {
      const origin = this.parts.get(key)!
      this.origins.set(key, origin)
      const seq = this.users.get(key)!
      if (
        !indexOnly &&
        row.seq >= seq &&
        seq > this.latestUserSeq &&
        (!this.session || row.sessionID === this.session)
      ) {
        this.session = row.sessionID
        this.latestUserSeq = seq
        this.current = origin
        this.boundaryAt = row.time ?? Date.now()
      }
    }
    const parent = this.parents.get(key) ?? key
    if (this.origins.has(parent)) return !!this.origins.get(parent)
    return row.sessionID === this.session && !!this.current
  }
}
