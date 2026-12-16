import { commandTopics } from './commandTopics.ts'
import { NAME_RE } from './constants.ts'
import { isSessionTransitionCommand } from './sessionTransitionGesture.ts'

export type Gesture = { tool: string; label?: string; detail?: true; receipt?: true }

const name = (x: unknown) => typeof x === 'string' && NAME_RE.test(x) ? x : undefined

// Only the public CUA title, never code, commentary, output or reasoning.
// Only display known UI vocabulary. Shape checks alone allow secrets or
// personal names consisting solely of letters through.
const uiWords = new Set((
  'проверяю сравниваю открываю изучаю ищу выбираю смотрю заполняю читаю обновляю ' +
  'доступ к в и на из для по с текущий текущую активную окно окну окна вкладку вкладки ' +
  'приложениям приложения приложение браузерам браузер браузера страницу страницы ' +
  'профиль форму настройки настройку интерфейс интерфейсу результат результаты ' +
  'отображение верстку вёрстку макет экрана экран список меню кнопку файл таблицу ' +
  'checking comparing opening reviewing inspecting reading searching selecting the a and ' +
  'for to in on mobile desktop layout access browser tabs tab window page prices results ' +
  'apps application settings profile interface form screen file menu button table'
).split(' '))
export function computerAction(args: unknown): Gesture {
  const tool = 'Computer Use'
  if (typeof args !== 'string') return { tool, label: 'Run automation' }
  try {
    const title = JSON.parse(args)?.title
    if (typeof title === 'string' && title.length <= 90 &&
        /^[A-Za-zА-Яа-яЁё]+(?: [A-Za-zА-Яа-яЁё]+){1,11}$/.test(title) &&
        title.toLowerCase().split(' ').every(word => uiWords.has(word)))
      return { tool, label: title }
  } catch {}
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
