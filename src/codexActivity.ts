import { commandTopics } from './commandTopics.ts'
import { NAME_RE } from './constants.ts'
import { isSessionTransitionCommand } from './sessionTransitionGesture.ts'

export type Gesture = { tool: string; label?: string; detail?: true; receipt?: true }

const name = (x: unknown) => typeof x === 'string' && NAME_RE.test(x) ? x : undefined

// Only the public CUA title, never code, commentary, output or reasoning.
// Telegram auto-links even plain text. Accept only a bounded public action
// phrase, not arbitrary title strings. Reject the whole title rather than
// clipping a credential, URL or code fragment into something innocuous.
const actionStart = /^(?:[a-z]{2,16}ing|[а-яё]{2,20}[ую](?:сь)?|повторно)$/i
const uiNames = new Set(['macOS', 'iOS', 'iCloud', 'TextEdit', 'GitHub', 'OpenAI', 'DevTools', 'YouTube'])
const sensitive = /(?:token|secret|password|passcode|passwd|credential|cookie|bearer|privatekey|apikey|токен|секрет|парол|ключ|куки|приватн)/i
const reserved = /^(?:key|sk|pk|ghp|otp|pin|auth|iap|http|https|www|curl|wget|sudo|bash|zsh|eval|exec|javascript|function|return|await|const|var|import|export|ssh|rm|echo|cat|chmod|python|node)$/i

function publicTitle(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 180 || /[^A-Za-zА-Яа-яЁё ,’'-]/.test(value)) return
  const words = value.split(' ')
  if (words.length < 2 || words.length > 20 || !actionStart.test(words[0])) return
  for (const [index, word] of words.entries()) {
    // A public-key label may name the field, never include a key value.
    if (index === words.length - 1 && word === 'key' && words[index - 1] === 'public') continue
    // No switches, repeated hyphens, embedded punctuation or mixed scripts.
    const bare = word.endsWith(',') ? word.slice(0, -1) : word
    const parts = bare.replace(/([A-Za-z])['’]s$/, '$1').split(/[-‑]/)
    if (parts.length > 2) return
    for (const part of parts) {
      if (!/^(?:[А-Яа-яЁё]{1,24}|[A-Z]?[a-z]{1,15}|[A-Z]{1,5})$/.test(part) && !uiNames.has(part)) return
      if (sensitive.test(part) || reserved.test(part)) return
    }
  }
  return value
}

export function computerAction(args: unknown): Gesture {
  const tool = 'Computer Use'
  if (typeof args === 'string') {
    try {
      const title = publicTitle(JSON.parse(args)?.title)
      if (title) return { tool, label: title }
    } catch {}
  }
  return { tool, label: 'Run automation' }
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
