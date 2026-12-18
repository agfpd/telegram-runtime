// bun scripts/proof-native-actions.ts ../tg-late-footer [local rollout]
// Only the synthetic fixture is displayed. Real replay reports counts only.
import { strict as assert } from 'node:assert'
import { resolve } from 'node:path'
import * as candidate from '../src/cli.ts'

const old: typeof candidate = await import(resolve(process.argv[2], 'src/cli.ts'))
const thread = '00000000-1111-2222-3333-444444444444'
const fixture = 'rollout-demo-' + thread + '.jsonl'
const rows: any[] = []
let n = 0
function exec(item?: object) {
  const id = String(++n)
  rows.push({ type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', call_id: id, input: 'PRIVATE' } })
  if (item) rows.push({ type: 'event_msg', payload: { type: 'item_completed', thread_id: thread,
    turn_id: 'turn', item: { id: 'exec-' + id, status: 'completed', ...item } } })
  rows.push({ type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: id, output: 'PRIVATE' } })
}
for (const personality of ['linus', 'owner']) {
  exec({ type: 'McpToolCall', server: 'iapeer', tool: 'send_to_peer', arguments: { personality, message: 'PRIVATE' },
    result: { structuredContent: { ok: true, delivered_to: { personality, runtime: 'codex' } } } })
}
for (const cmd of ['git status', 'python3 snapshot.py', 'docker compose ps', 'telegram-runtime doctor --strict',
  'iapeer list', 'unlisted-app --pass PRIVATE', '/private/hidden']) {
  exec({ type: 'CommandExecution', command: ['/bin/zsh', '-lc', cmd], exit_code: 0 })
}
exec({ type: 'Extension', kind: 'web.search', query: 'PRIVATE' })
exec({ type: 'FileChange', changes: ['PRIVATE'] })
exec()
for (const api of [old, candidate]) {
  const events = rows.flatMap(api.codexActivityParser(fixture, name => name === 'owner'))
  const text = api.renderActivity('Working', events, true)
  console.log(api === old ? 'before' : 'after', text)
  if (api === candidate) {
    assert(text.includes('iapeer.send_to_peer → linus') && text.includes('Ran git status'))
    assert.equal(text.match(/▸ exec$/gm)?.length, 1)
    assert(!/PRIVATE|owner|JavaScript|snapshot|compose|strict|private|running/i.test(text))
  }
}
const path = process.argv[3]
if (path) {
  const parse = candidate.codexActivityParser(path, () => false)
  let wrappers = 0, plain = 0, receipts = 0, commands = 0, native = 0
  for (const line of (await Bun.file(path).text()).split('\n')) {
    if (!line) continue
    const row = JSON.parse(line)
    if (row.payload?.type === 'custom_tool_call' && row.payload.name === 'exec') wrappers++
    for (const e of parse(row)) {
      if (e.tool === 'exec') plain++
      if (e.receipt) receipts++
      if (e.tool === 'CommandExecution' || e.tool === 'Ran') commands++
      if (e.detail) native++
    }
  }
  console.log({ wrappers, plain, receipts, commands, native })
}
