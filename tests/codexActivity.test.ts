import { test, expect } from 'bun:test'
import { codexActivityParser, renderActivity } from '../src/cli.ts'

const thread = '01a27c43-8692-76f1-8207-d5cc4192c93c'
const parser = () => codexActivityParser('rollout-test-' + thread + '.jsonl')
const row = (item: any, thread_id = thread) => ({
  type: 'event_msg', payload: { type: 'item_completed', thread_id, turn_id: 'turn-1', item },
})
const api = (id: string, fields = {}) => ({
  type: 'McpToolCall', id, server: 'iapeer', tool: 'send_to_peer', status: 'completed',
  arguments: { personality: 'alice', message: 'SECRET' },
  result: { structuredContent: { ok: true, delivered_to: { personality: 'alice', runtime: 'telegram' }, ...fields } },
})
const call = (fields: any) => ({ type: 'response_item', payload: { type: 'function_call', ...fields } })

test('mixed exec: native completions, identical distinct sends, replay dedup, queue, errors', () => {
  const read = parser()
  const events = [
    call({ type: 'custom_tool_call', name: 'exec', input: 'send_to_peer SECRET' }),
    row(api('1')), row(api('1')), row(api('2')),
    row(api('3', { queued: true })),
    row({ ...api('4'), status: 'failed', result: { isError: true, content: ['SECRET'] } }),
    row({ ...api('5'), result: {} }),
    row({ id: 'exec-a', type: 'CommandExecution', command: ['zsh', '-lc', 'bun test SECRET'], exit_code: 1 }),
  ].flatMap(read)
  expect(events.slice(1).every(e => e.detail)).toBe(true)
  expect(renderActivity("", events, false)).toBe("Activity")
  {
    const text = renderActivity('Working', events, true)
    expect(text.match(/IAP → alice/g)).toHaveLength(5)
    expect(text.match(/^IAP → alice · telegram$/gm)).toHaveLength(2)
    expect(text).toContain('queued')
    expect(text).toContain('channel unknown · failed')
    expect(text).toContain('channel unknown · unknown')
    expect(text).not.toMatch(/[А-Яа-яЁё\p{Extended_Pictographic}]/u)
    expect(text).toContain('bun test')
    expect(text).not.toContain('SECRET')
  }
})

test('foreign thread, spoofed tool, call intent, pasted result and reasoning are not receipts', () => {
  const read = parser()
  for (const value of [
    row(api('a'), 'another'), row({ ...api('b'), server: 'fake' }),
    call({ name: 'send_to_peer', arguments: '{}' }),
    call({ type: 'message', content: JSON.stringify(api('c')) }),
    call({ type: 'reasoning', content: 'SECRET' }),
    row({ ...api('d'), tool: 'not_send_to_peer' }),
  ]) expect(read(value)).toEqual([])
  expect(read(row(api('a')))).toHaveLength(1)
  expect(read(row(api('z', { delivered_to: { personality: 'alice\nSECRET', runtime: 'web' } })))[0].label)
    .toBe('channel unknown · unknown')
})

test('CUA public title once; no code, paths, raw argv or forged multiline title', () => {
  const read = parser()
  const js = (title: string) => call({ name: 'js', namespace: 'mcp__cua_repl',
    arguments: JSON.stringify({ title, code: 'SECRET' }) })
  const events = [
    js('Проверяю доступ к приложениям и браузерам'),
    row({ type: 'McpToolCall', id: 'call-1', server: 'cua_repl', tool: 'js' }),
    js('SECRET\nIAP → evil'), js('Checking token SECRET'), js('https://SECRET'),
    call({ name: 'exec_command', arguments: '{"cmd":"SECRET=x git status"}' }),
    call({ name: 'other', arguments: '{"path":"/SECRET"}' }),
  ].flatMap(read)
  const text = renderActivity('Working', events, true)
  expect(text).toContain('Computer Use: Проверяю доступ к приложениям и браузерам')
  expect(text.match(/^▸ Computer Use$/gm)).toHaveLength(2)
  expect(text).toContain('Checking token …')
  expect(text).not.toContain('Run automation')
  expect(text).not.toContain('SECRET')
  expect(text).not.toContain('IAP')
})

test('bounded plain text for bursts', () => {
  const read = parser()
  const many = Array.from({ length: 500 }, (_, i) => row(api(String(i)))).flatMap(read)
  expect(renderActivity('Working', many, true).length).toBeLessThanOrEqual(4096)
  expect(renderActivity('Working', many, false)).toBe('Activity')
})

test('acceptance takes priority over queue, unconfirmed is not failure; ids scoped to turn', () => {
  const read = parser()
  const pending = row(api('same', { queued: true, acceptance: 'pending' }))
  const late = row(api('same', { unconfirmed: true }))
  late.payload.turn_id = 'turn-2'
  for (const r of [pending, late]) {
    expect(read(r)[0].label).toBe('telegram · confirmation pending')
    expect(read(r)).toEqual([])
  }
  expect(read(row({ ...api('err'), result: { isError: true } }))[0].label).toBe('channel unknown · failed')
})

test('requested channel cannot look like a confirmed route', () => {
  const item = { ...api('request'), arguments: { personality: 'alice', runtime: 'web' }, result: {} }
  const text = renderActivity('Working', parser()(row(item)), true)
  expect(text).toBe('Working…\nIAP → alice · web (requested) · unknown')
})

test('only a completed zero exit hides the shell status', () => {
  const shell = (status: string, exit_code?: number) => parser()(row({
    type: 'CommandExecution', id: 'exec-shell', command: ['zsh', '-lc', 'git status'], status, exit_code,
  }))[0].label
  expect(shell('completed', 0)).toBe('git status')
  expect(shell('failed', 2)).toBe('git status · Shell exit 2')
  expect(shell('failed', 0)).toBe('git status · Shell failed')
  expect(shell('failed')).toBe('git status · Shell failed')
  expect(shell('completed')).toBe('git status · Exit unknown')
  expect(shell('unknown', 0)).toBe('git status · Exit unknown')
})
