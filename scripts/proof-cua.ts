import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import * as candidate from '../src/cli.ts'

// Offline only. Feed the fixed incident's timestamp/title projection on stdin.
// No rollout bodies, code, results, screenshots or raw titles in reports.
const old: typeof candidate = await import(resolve(process.argv[2], 'src/cli.ts'))
const rows: string[] = []
for (const line of (await Bun.stdin.text()).trimEnd().split('\n')) {
  const [time, title] = line.split('\t')
  assert(time && title && /^2026-12-16T12:4[0-8]:/.test(time), 'expected timestamp and public title')
  rows.push(JSON.stringify({ timestamp: time, type: 'response_item', payload: {
    type: 'function_call', name: 'js', namespace: 'mcp__cua_repl', arguments: JSON.stringify({ title }),
  } }))
}
assert.equal(rows.length, 32)
function replay(api: typeof candidate, report = false) {
  const events: ReturnType<typeof api.codexLineEvents> = []
  let matched = 0, key = 0, credential = 0, other = 0
  for (const line of rows) {
    const row = JSON.parse(line)
    const batch = api.codexLineEvents(row)
    events.push(...batch)
    const frame = api.renderActivity('Working', events, true)
    if (report) {
      assert.equal(batch.length, 1)
      const title = JSON.parse(row.payload.arguments).title
      if (batch[0].label === title) matched++
      else if (/\bkey\b/i.test(title)) key++
      else if (/credential/i.test(title)) credential++
      else other++
      assert(frame.length <= 4096)
    }
  }
  const final = api.renderActivity('Working', events, false)
  if (report) {
    assert.equal(final, 'Worked for 1s')
    console.log({ rows: rows.length, matched, unmatched: { key, credential, other }, final })
    if (api === candidate) assert.equal(matched, rows.length)
  }
}
replay(old, true)
replay(candidate, true)
const times: number[][] = [[], []], cpu: number[][] = [[], []]
for (let i = 0; i < 220; i++) {
  for (const n of i % 2 ? [0, 1] : [1, 0]) {
    const start = process.cpuUsage(), t = performance.now()
    replay(n ? candidate : old)
    const ms = performance.now() - t, cost = process.cpuUsage(start)
    if (i < 20) continue
    times[n].push(ms)
    cpu[n].push((cost.user + cost.system) / 1000)
  }
}
for (const n of [0, 1]) {
  const ms = times[n].sort((a, b) => a - b)
  console.log(n ? 'after' : 'before', { p50ms: ms[99], p95ms: ms[189], cpuMedianMs: cpu[n].sort((a, b) => a - b)[99] })
}
