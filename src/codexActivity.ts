import { commandTopics } from './commandTopics.ts'
import { NAME_RE } from './constants.ts'
import { isSessionTransitionCommand } from './sessionTransitionGesture.ts'

export type Gesture = { tool: string; label?: string; detail?: true; receipt?: true }

const name = (x: unknown) => nativeId(x) && NAME_RE.test(x) ? x : undefined

// Only the native public title is eligible. Topics ("API key", "credentials",
// etc.) are ordinary text, not evidence of a secret. Remove value-shaped
// spans before clipping: Telegram auto-links even without parse_mode.
const field = /^(?:key|api[-_]?key|(?:access[-_]?|refresh[-_]?)?token|secret|password|passcode|passwd|credentials?|cookie|authorization|otp|pin|ключ|пароль|токен|секрет)$/iu
const opaque = /(?:[a-z0-9_+-]{24,}|[a-f0-9]{16,}|[a-z0-9_-]{8,}\.[a-z0-9_-]{8,}\.[a-z0-9_-]{8,}|\d{5,}|(?:sk|pk|gh[pousr]|github_pat|xox[baprs])[_-][a-z0-9_-]+|(?:AKIA|ASIA)[A-Z0-9]{16})/i
const link = /(?:@|^#|:\/\/|(?:https?|mailto|tel|tg|data|javascript):|[\p{L}\d-]\.\p{L}|\d+\.\d+\.\d+\.\d+)/iu

export function publicTitle(value: unknown): string | undefined {
  if (typeof value !== 'string') return
  // Bound work even on malformed input. Remove invisible formatting, flatten
  // whitespace, and do not allow a title to impersonate another activity row.
  const text = value.slice(0, 2048)
    .replace(/[\p{Cf}\p{Cs}\uFE00-\uFE0F]/gu, '')
    .replace(/[\p{Cc}\p{Z}\s]+/gu, ' ').trim()
  if (!text || /IAP\s*→|-----BEGIN |[\x60{}]|=>|;\s*(?:return|await|const|let|var)\s/u.test(text)) return
  const words: string[] = []
  let length = 0
  for (const word of text.split(' ')) {
    const prev = words.at(-1) ?? ''
    // Quoted assignments, flags and authorization headers may span multiple
    // words. Stop at the value boundary rather than guessing where they end.
    const separator = word.search(/[:=]/)
    const name = separator > 0 ? word.slice(0, separator) : ''
    if (name && field.test(name)) {
      words.push(name + word[separator], '…')
      break
    }
    if (/^--|=|\$[\w{]/u.test(word) ||
        (field.test(prev) && /^(?:[:'"«]|[A-Z]{6,}$)/u.test(word)) ||
        (/^bearer$/i.test(prev) && !/^tokens?$/i.test(word))) {
      words.push('…')
      break
    }
    const mixed = word.length >= 12 && /[a-z]/i.test(word) && /\d/.test(word)
    const redacted = (/[\\/]/.test(word) && !/^[A-Z]{2,3}\/[A-Z]{2,3}$/.test(word)) || link.test(word) || opaque.test(word) || mixed ||
      /(?:^|[.:])[/\\][\w.~]|[A-Za-z]:\\|\w+\([^)]*\)|(?:[a-z][A-Z]){4}/u.test(word)
    const part = redacted ? '…' : word
    words.push(part)
    length += part.length + 1
    if (length > 181) break
  }
  let label = words.join(' ')
  if (label.length > 180) label = label.slice(0, 179).replace(/[\uD800-\uDBFF]$/, '') + '…'
  return /[\p{L}\p{N}]/u.test(label) ? label : undefined
}

export function computerAction(args: unknown): Gesture {
  const tool = 'Computer Use'
  if (typeof args === 'string') {
    try {
      const title = publicTitle(JSON.parse(args)?.title)
      if (title) return { tool, label: title }
    } catch {}
  }
  return { tool }
}

// Reject links, paths, controls and token-shaped strings even in forged
// protocol fields. argv[0] has a stricter grammar than a native tool id.
export function nativeId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(value) &&
    !opaque.test(value) && !/^(?:sk|pk|gh[pousr]|xox[baprs]|github_pat|glpat|npm|pypi)[-_]/i.test(value) &&
    !/(?:secret|password|passwd|bearer|api[-_]?key|private[-_]?key|access[-_]?token)/i.test(value)
}

// Only the literal, unquoted executable at the start. Never recover a name
// from an expansion, assignment, quoted string, path, alias or argument.
export function commandHint(cmd: string): string | undefined {
  if (cmd.length > 4096 || /[\r\n\0]/.test(cmd)) return
  const first = /^[ \t]*([a-z][a-z0-9_-]{0,47})(?=[ \t]|$)/.exec(cmd)?.[1]
  if (!nativeId(first) || field.test(first) || /(?:\d[a-z_-]*){4}/.test(first)) return
  return first
}

// Only schema discriminators, never an input, output, free-form error or URL.
export function external(type: unknown): type is string {
  return typeof type === 'string' && /^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/.test(type) &&
    !/reasoning|thinking|analysis|^system|developer|instruction|context|compaction|metadata|^(?:Agent|User)?Message$|SubAgentActivity|telemetry|token_usage|session_meta|internal|protocol|approval|heartbeat|progress|trace|assessment|^(?:Plan|TokenCount|TurnStarted|TurnComplete|Status|Hook|Lifecycle|Usage)/i.test(type)
}

export function failed(i: any) {
  return i?.status === 'failed' || i?.status === 'error' || i?.failure != null ||
    i?.error != null || i?.result?.isError === true
}

export function markFailed(event: Gesture) {
  if (!/(?:^| · )failed$/.test(event.label ?? '')) event.label = [event.label, 'failed'].filter(Boolean).join(' · ')
}

function kinds(values: any[], allowed: string[]) {
  return [...new Set<string>(values.map(v => v?.type).filter(t => allowed.includes(t)))]
}

export function externalAction(i: any, kind: string): Gesture {
  let tool = nativeId(kind) ? kind : 'Action'
  let label: string | undefined
  if (kind === 'web.search' || kind === 'web_search_call') {
    tool = 'web.search'
    const t = i.action?.type
    label = t === 'open_page' || t === 'openPage' ? 'openPage'
      : t === 'find_in_page' || t === 'findInPage' ? 'findInPage'
      : t === 'search' ? 'search' : t ? 'other' : undefined
  } else if (kind === 'image_gen.generation' || kind === 'clock.sleep') tool = kind
  else if (kind === 'FileChange' && i.changes && typeof i.changes === 'object') {
    label = kinds(Object.values(i.changes), ['add','update','delete']).join(' · ')
  }
  const event = label ? { tool, label } : { tool }
  if (failed(i)) markFailed(event)
  return event
}

function mcp(i: any): Gesture | undefined {
  if (i.tool === 'send_to_peer') return
  const app = typeof i.appName === 'string' && i.appName.length <= 64 &&
    i.appName.split(' ').every((word: string) => nativeId(word) && !field.test(word)) ? i.appName : undefined
  const action = nativeId(i.actionName) ? i.actionName : undefined
  const qualified = nativeId(i.server) && nativeId(i.tool) ? i.server + '.' + i.tool : undefined
  if (!qualified && !app && !action) return
  const event: Gesture = i.server === 'cua_repl' && i.tool === 'js'
    ? computerAction(JSON.stringify({ title: i.arguments?.title }))
    : { tool: app ?? qualified ?? 'MCP' }
  if (action && action !== event.tool && !event.label) event.label = action
  else if (app && !event.label && nativeId(i.tool)) event.label = i.tool
  if (failed(i)) markFailed(event)
  return event
}

function command(item: any): Gesture[] {
  const argv = item.command
  const cmd = Array.isArray(argv) && (argv[1] === '-lc' || argv[1] === '-c') &&
    typeof argv[2] === 'string' ? argv[2] : ''
  if (/iapeer/.test(cmd) && isSessionTransitionCommand(cmd)) return []
  const shell = Array.isArray(argv) && typeof argv[0] === 'string' && /^(?:\/bin\/)?(?:zsh|bash|sh)$/.test(argv[0])
  const topics = shell ? commandTopics(cmd) : []
  if (!topics.length) {
    const direct = Array.isArray(argv) && typeof argv[0] === 'string' && !/\s/.test(argv[0]) ? argv[0] : ''
    const program = shell ? commandHint(cmd) : commandHint(direct)
    if (program) topics.push(program)
  }
  const code = item.exit_code
  const status = Number.isSafeInteger(code) && code !== 0 ? 'Shell exit ' + code
    : failed(item) ? 'Shell failed'
    : code === 0 && item.status === 'completed' ? undefined : 'Exit unknown'
  // A compound command can short-circuit; its literal topics do not
  // establish which individual subcommands actually ran.
  const simple = topics.length === 1 && !/[;&|]/.test(cmd)
  const tool = simple ? 'Ran' : 'CommandExecution'
  const parsed = kinds(Array.isArray(item.parsed_cmd) ? item.parsed_cmd : [], ['read','search','list_files'])
  const label = [...new Set([...topics, ...parsed]), status].filter(Boolean).join(' · ')
  return [{ tool, ...(label ? { label } : {}), detail: true }]
}

function receipt(item: any, isOperator?: (peer: string) => boolean): Gesture[] {
  const r = item.result
  const s = r?.structuredContent
  const dest = s?.delivered_to
  const peer = name(dest?.personality)
  const runtime = name(dest?.runtime)
  const requested = name(item.arguments?.personality)
  if ((requested && isOperator?.(requested)) || (peer && isOperator?.(peer)) || (!requested && !peer)) return []
  const failed = item.status === 'failed' || r?.isError === true || s?.ok === false
  const routed = !failed && item.status === 'completed' && s?.ok === true &&
    peer && runtime && (!requested || peer === requested)
  const status = failed ? 'failed' : !routed ? 'unknown'
    : s.acceptance === 'pending' || s.unconfirmed === true || s.queuedBy === 'acceptance' ? 'confirmation pending'
    : s.queued === true || s.pending === true ? 'queued'
    : undefined // only confirmed sends omit the status suffix
  const target = routed ? peer : requested ?? '?'
  const requestedChannel = name(item.arguments?.runtime)
  const channel = routed ? runtime : requestedChannel ? requestedChannel + ' (requested)' : 'channel unknown'
  return [{ tool: item.server + '.' + item.tool, label: status ? target + ' · ' + channel + ' · ' + status : target,
    detail: true, receipt: true }]
}

// Per live reader. No second scan, no global delivery log or timestamp joins.
// A completion enriches an existing frame; it must never open another status.
export function completedActions(path: string, nested: () => void, direct: Map<string, Gesture>, edited: () => void, isOperator?: (peer: string) => boolean) {
  const thread = /-([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\.jsonl$/.exec(path)?.[1]
  const seen = new Set<string>()
  return (row: any): Gesture[] => {
    const p = row?.payload
    if (!thread || row?.type !== 'event_msg' || p?.type !== 'item_completed' || p.thread_id !== thread) return []
    const i = p.item
    if (!i || typeof i.id !== 'string' || !i.id || i.id.length > 160 ||
        typeof p.turn_id !== 'string' || !p.turn_id || p.turn_id.length > 160) return []
    const key = p.turn_id + '\0' + i.id
    if (seen.has(key)) return []
    const child = i.id.startsWith('exec-')
    const send = i.type === 'McpToolCall' && i.server === 'iapeer' && i.tool === 'send_to_peer'
    const prior = direct.get(i.id)
    if (child && !prior) nested()
    if (!external(i.type)) return []
    seen.add(key)
    if (send) return receipt(i, isOperator)
    let event: Gesture | undefined
    if (i.type === 'CommandExecution') {
      if (child || prior) event = command(i)[0]
    } else if (i.type === 'McpToolCall') {
      if (child || prior) event = mcp(i)
    } else if (i.type === 'Extension') {
      if (external(i.kind)) event = externalAction(i, i.kind)
    } else if (i.type === 'ImageView' || i.type === 'FileChange' ||
        /(?:ToolCall|Action|Execution|Invocation|Operation)$/.test(i.type) ||
        (child && ['input','arguments','action','result','output','results','command'].some(k => Object.hasOwn(i,k)))) {
      event = externalAction(i, i.type)
    }
    if (!event) return []
    if (!prior) return [{ ...event, detail: true }]
    // Same native call, not another step. Never lose the original CUA
    // title or replace a precise direct name with a generic completion.
    const before = { tool: prior.tool, label: prior.label }
    if (i.type === 'CommandExecution' || i.type === 'FileChange' ||
        (i.type === 'Extension' && event.tool !== 'Action') ||
        (i.type === 'McpToolCall' && (i.appName || i.actionName || (!prior.label && event.tool === 'Computer Use')))) {
      prior.tool = event.tool
      if (event.label) prior.label = event.label
    }
    if (failed(i) && i.type !== 'CommandExecution') markFailed(prior)
    if (prior.tool !== before.tool || prior.label !== before.label) edited()
    return []
  }
}
