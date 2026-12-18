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
    expect(text.match(/iapeer\.send_to_peer · alice/g)).toHaveLength(5)
    expect(text.match(/^▸ iapeer\.send_to_peer · alice$/gm)).toHaveLength(2)
    expect(text.split('\n')[0]).toBe('Working…')
    expect(text.split('\n').slice(1).every(line => /^▸ [^▸]+$/.test(line))).toBe(true)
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
    .toBe('alice · channel unknown · unknown')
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
    expect(read(r)[0].label).toBe('alice · telegram · confirmation pending')
    expect(read(r)).toEqual([])
  }
  expect(read(row({ ...api('err'), result: { isError: true } }))[0].label).toBe('alice · channel unknown · failed')
})

test('requested channel cannot look like a confirmed route', () => {
  const item = { ...api('request'), arguments: { personality: 'alice', runtime: 'web' }, result: {} }
  const text = renderActivity('Working', parser()(row(item)), true)
  expect(text).toBe('Working…\n▸ iapeer.send_to_peer · alice · web (requested) · unknown')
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

test('only unwrapped exec uses its own name; native sends to the operator stay hidden', () => {
  const read = codexActivityParser('rollout-' + thread + '.jsonl', peer => peer === 'alice')
  const run = (id: string) => call({ type: 'custom_tool_call', name: 'exec', call_id: id, input: 'SECRET' })
  const end = (id: string) => call({ type: 'custom_tool_call_output', call_id: id, output: 'SECRET' })
  expect([run('w'), row(api('exec-1')), end('w')].flatMap(read)).toEqual([])
  expect([run('x'), row({ type: 'McpToolCall', id: 'exec-2', server: 'example', tool: 'browse',
    arguments: { url: 'SECRET' } }), end('x')].flatMap(read)).toEqual([{ tool: 'example.browse', detail: true }])
  expect([run('y'), end('y'), end('y')].flatMap(read)).toEqual([{ tool: 'exec', detail: true }])
  expect([run('z'), row({ type: 'FileChange', id: 'exec-3', changes: ['/SECRET'] }), end('z')].flatMap(read))
    .toEqual([{ tool: 'FileChange', detail: true }])
})

test('safe program names are not a dictionary, argument paths and credentials stay private', () => {
  const render = (cmd: string) => renderActivity('Working', parser()(row({ type: 'CommandExecution',
    id: 'exec-c', status: 'completed', exit_code: 0, command: ['/bin/zsh', '-lc', cmd] })), true)
  for (const [cmd, label] of [
    ['git status --porcelain', 'git status'], ['python3 snapshot.py', 'python3'], ['docker compose ps', 'docker'],
    ['telegram-runtime doctor --strict', 'telegram-runtime'], ['iapeer list', 'iapeer'],
    ['custom-build_7 --token=SECRET /private/file', 'custom-build_7'],
  ]) expect(render(cmd)).toBe('Working…\n▸ Ran ' + label)
  for (const cmd of ['/SECRET/x args', 'SECRET=bad hidden', '$PROGRAM args', '"SECRET" args',
    'sk-live-secret arg', 'ghp_myprivatevalue arg', 'deadbeef00000000', 'token', 'my-secret-binary',
    '$(echo SECRET)', 'mytool\nSECRET', 'user@domain.tld', './file', 'github_pat_abcd']) {
    expect(render(cmd)).toBe('Working…\n▸ CommandExecution')
  }
})

test('MCP ids and public CUA title only; no forged identifiers or argument labels', () => {
  const read = parser()
  const mcp = (server: string, tool: string) => row({ type: 'McpToolCall', id: 'exec-' + server,
    server, tool, arguments: { title: 'Checking example', code: 'SECRET' } })
  expect(read(mcp('cua_repl', 'js'))).toEqual([{ tool: 'Computer Use', label: 'Checking example', detail: true }])
  expect(read(mcp('fake\n', 'js'))).toEqual([])
  expect(read(mcp('fake', 'ghp_secret'))).toEqual([])
  expect(read(call({ name: 'sk-live-private' }))).toEqual([])
})
