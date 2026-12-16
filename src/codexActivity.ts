import { commandTopics } from './commandTopics.ts'
import { NAME_RE } from './constants.ts'
import { isSessionTransitionCommand } from './sessionTransitionGesture.ts'

export type Gesture = { tool: string; label?: string; detail?: true; receipt?: true }

const name = (x: unknown) => typeof x === 'string' && NAME_RE.test(x) ? x : undefined

// Only the native public title is eligible. Topics ("API key", "credentials",
// etc.) are ordinary text, not evidence of a secret. Remove value-shaped
// spans before clipping: Telegram auto-links even without parse_mode.
const field = /^(?:key|api[-_]?key|(?:access[-_]?|refresh[-_]?)?token|secret|password|passcode|passwd|credentials?|cookie|authorization|otp|pin|ключ|пароль|токен|секрет)$/iu
const opaque = /(?:[a-z0-9_+-]{24,}|[a-f0-9]{16,}|[a-z0-9_-]{8,}\.[a-z0-9_-]{8,}\.[a-z0-9_-]{8,}|\d{5,}|(?:sk|pk|gh[pousr]|github_pat|xox[baprs])[_-][a-z0-9_-]+|(?:AKIA|ASIA)[A-Z0-9]{16})/i
const link = /(?:@|^#|:\/\/|(?:https?|mailto|tel|tg|data|javascript):|[\p{L}\d-]\.\p{L}|\d+\.\d+\.\d+\.\d+)/iu

function publicTitle(value: unknown): string | undefined {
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
    const redacted = link.test(word) || opaque.test(word) || mixed ||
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

// Return constants only. The command itself may contain credentials, including argv[0].
export function commandHint(cmd: string): string | undefined {
  return /^(?:git|bun|npm|tsc|rg|grep|ls|cat|sed|head|tail|find|wc|printf|pwd|diff|node|python3|curl)(?=\s|$)/.exec(cmd.trimStart())?.[0]
}

function command(item: any): Gesture[] {
  const argv = item.command
  const cmd = Array.isArray(argv) && (argv[1] === '-lc' || argv[1] === '-c') &&
    typeof argv[2] === 'string' ? argv[2] : ''
  if (/iapeer/.test(cmd) && isSessionTransitionCommand(cmd)) return []
  const topics = typeof argv?.[0] === 'string' && /^(?:\/bin\/)?(?:zsh|bash|sh)$/.test(argv[0])
    ? commandTopics(cmd) : []
  const code = item.exit_code
  const status = Number.isSafeInteger(code) && code !== 0 ? 'Shell exit ' + code
    : item.status === 'failed' ? 'Shell failed'
    : code === 0 && item.status === 'completed' ? undefined : 'Exit unknown'
  const topic = topics.length ? topics.join(' · ') : 'Run command'
  return [{ tool: topics.length ? 'In command' : 'Shell',
    label: status ? topic + ' · ' + status : topic, detail: true }]
}

function receipt(item: any): Gesture[] {
  const r = item.result
  const s = r?.structuredContent
  const dest = s?.delivered_to
  const peer = name(dest?.personality)
  const runtime = name(dest?.runtime)
  const requested = name(item.arguments?.personality)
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
  return [{ tool: 'IAP → ' + target, label: status ? channel + ' · ' + status : channel, detail: true, receipt: true }]
}

// Per live reader. No second scan, no global delivery log or timestamp joins.
// A completion enriches an existing frame; it must never open another status.
export function completedActions(path: string) {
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
    let out: Gesture[]
    if (i.type === 'McpToolCall' && i.server === 'iapeer' && i.tool === 'send_to_peer') out = receipt(i)
    else if (i.id.startsWith('exec-') && i.type === 'CommandExecution') out = command(i)
    else if (i.id.startsWith('exec-') && i.type === 'FileChange') out = [{ tool: 'Patch', detail: true }]
    else return []
    seen.add(key)
    return out
  }
}
