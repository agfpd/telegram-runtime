import { resolve } from 'node:path'
import { strict as assert } from 'node:assert'
import * as candidate from '../src/cli.ts'
import type { Gesture } from '../src/codexActivity.ts'

// Offline replay. Inputs: exported baseline tree, local rollout (never commit it).
const [, , base, path] = process.argv
const before: typeof candidate = await import(resolve(base, 'src/cli.ts'))
const cua = process.argv[4]
if (cua && !cua.startsWith('--')) {
  const line = (await Bun.file(cua).text()).split('\n').find(x => x.startsWith('{') &&
    x.slice(0, 400).includes('"ordinal":6174,') && x.slice(0, 400).includes('"namespace":"mcp__cua_repl"'))
  assert(line)
  const call = JSON.parse(line)
  const shown = candidate.codexLineEvents(call)
  assert.equal(shown[0]?.tool, 'Computer Use')
  assert.equal(shown[0]?.label, 'Проверяю доступ к приложениям и браузерам')
  console.log('CUA:', before.codexLineEvents(call)[0].tool, '→', shown)
}
const batches = new Map<number, string[]>()
const sample: string[] = []
for (const line of (await Bun.file(path).text()).split('\n')) {
  // Only action records. No message, reasoning, command output records or narration.
  const header = line.slice(0, 400)
  if (!/"type":"response_item","payload":\{"type":"(?:custom_tool_call|function_call|tool_search_call|local_shell_call)"/.test(header) &&
      !/"type":"event_msg","payload":\{"type":"item_completed",.*"item":\{"type":"(?:McpToolCall|CommandExecution|FileChange)"/.test(header)) continue
  const row = JSON.parse(line)
  if (row.ordinal > 3529) break
  if (row.ordinal === 2993) {
    for (const api of [before, candidate]) {
      const txt = api.renderActivity('Working', api.codexActivityParser(path)(row), true)
      console.log(txt)
      if (api === candidate) assert(txt.endsWith('tail · grep · sed'))
    }
  }
  if (row.ordinal >= 3525) sample.push(line)
  const tick = Math.floor(Date.parse(row.timestamp) / 500)
  if (!batches.has(tick)) batches.set(tick, [])
  batches.get(tick)!.push(line)
}

// Dense mode is an upper bound on duty cycle: suppress every idle poll.
// Otherwise model up to 3 seconds of quiet polling after each action batch.
const ticks: string[][] = []
let previous = 0
for (const [tick, lines] of batches) {
  if (previous && !process.argv.includes('--dense')) {
    for (let j = 1; j <= 6 && j < tick - previous; j++) ticks.push([])
  }
  ticks.push(lines)
  previous = tick
}

function replay(next: boolean, example = false) {
  const api = next ? candidate : before
  const parse = api.codexActivityParser(path)
  const events: Gesture[] = []
  let frames = 0
  let receipts = 0
  for (const lines of example ? [sample] : ticks) {
    let dirty = false
    for (const line of lines) {
      for (const e of parse(JSON.parse(line))) {
        dirty ||= !e.detail
        if (e.receipt) receipts++
        events.push(e)
      }
    }
    if (dirty) {
      frames++
      assert(api.renderActivity('Working', events, true).length <= 4096)
    }
  }
  const collapse = api.renderActivity('Working', events, false)
  if (example) {
    const active = api.renderActivity('Working', events, true)
    assert.equal(receipts, 1)
    if (next) {
      assert(/^▸ iapeer\.send_to_peer → [a-z0-9-]+$/m.test(active))
      assert(active.includes('git status · git ls-remote · npm view'))
    }
    console.log(active, '\n' + collapse)
  }
  return { frames, receipts }
}

console.log({ ticks: ticks.length, batches: batches.size, rows: [...batches.values()].flat().length })
for (const next of [false, true]) {
  replay(next, true)
  console.log(next ? 'after' : 'before', replay(next))
}
const timings: number[][] = [[], []], cpu: number[][] = [[], []]
for (let i = 0; i < 110; i++) {
  for (const n of i % 2 ? [0, 1] : [1, 0]) {
    const start = process.cpuUsage(), t = performance.now()
    replay(!!n)
    const elapsed = performance.now() - t, usage = process.cpuUsage(start)
    if (i < 10) continue
    timings[n].push(elapsed)
    cpu[n].push((usage.user + usage.system) / 1000)
  }
}
for (const n of [0, 1]) {
  const ms = timings[n].sort((a, b) => a - b)
  console.log(n ? 'after' : 'before', { p50ms: ms[49], p95ms: ms[94],
    cpuMedianMs: cpu[n].sort((a, b) => a - b)[49] })
}

// Synthetic shell outcomes on the same production path. No command is run.
for (const [status, exit_code, expected] of [
  ['completed', 0, 'git status'], ['failed', 2, 'git status · Shell exit 2'],
  ['failed', null, 'git status · Shell failed'], ['completed', null, 'git status · Exit unknown'],
] as const) {
  const thread_id = path.slice(-42, -6)
  const events = candidate.codexActivityParser(path)({ type: 'event_msg', payload: {
    type: 'item_completed', thread_id, turn_id: 'test', item: {
      id: 'exec-test', type: 'CommandExecution', command: ['zsh', '-lc', 'git status'], exit_code, status,
    },
  } })
  assert.equal(events[0]?.label, expected)
  console.log(candidate.renderActivity('Working', events, true))
}
