// Only native identifiers, never arbitrary labels, configuration, prompt
// strings or provider credentials. An OpenCode variant need not be effort.
export function modelLabel(model: unknown, effort?: unknown): string {
  const id = typeof model === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,63}$/.test(model) &&
    !/^(?:sk-|gh[pousr]_|Bearer|https?:|unknown$|synthetic$)/i.test(model) ? model : ''
  const level = typeof effort === 'string' && /^(none|minimal|low|medium|high|xhigh|max)$/.test(effort) ? effort : ''
  return [id, level].filter(Boolean).join(' · ')
}

// Per rollout, never per peer. turn_context normally precedes the native
// user message. A second user message may steer the SAME Codex turn.
export class CodexTurn {
  label = ''
  model = ''
  private id?: string
  private started?: string
  private complete = false
  get completed() { return this.complete }
  revision = 0

  constructor(private cwd?: string) {}

  reset(id?: string) {
    this.id = id
    this.started = undefined
    this.complete = false
    this.label = ''
    this.model = ''
    this.revision++
  }

  // True when previously collected metrics must be dropped.
  observe(row: any): boolean {
    const p = row.payload
    if (!p) return false
    if (row.type === 'event_msg') {
      if (p.type === 'task_complete') this.complete = true
      if (p.type === 'task_started' || p.type === 'turn_aborted') {
        this.reset(p.type === 'task_started' ? p.turn_id : undefined)
        this.started = this.id
        return true
      }
    }
    if (row.type === 'response_item' && p.type === 'message' && p.role === 'user' && (this.complete || !this.id)) {
      this.reset()
      return true
    }
    if (row.type !== 'turn_context') return false
    const id = p.turn_id
    const started = this.started
    const valid = (!started || started === id) && typeof id === 'string' && id.length > 0 && id.length <= 160 &&
      (!this.cwd || p.cwd == null || p.cwd === this.cwd)
    const next = valid ? modelLabel(p.model, p.effort) : ''
    const changed = this.complete || !valid || (this.id != null && this.id !== id) || this.label !== next
    if (changed) this.reset(valid ? id : undefined)
    this.started = started
    this.id = valid ? id : started
    this.label = next
    this.model = valid ? modelLabel(p.model) : ''
    return changed
  }
}
