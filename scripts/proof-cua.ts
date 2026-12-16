import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import * as candidate from '../src/cli.ts'

// Offline only: bun scripts/proof-cua.ts /path/to/v0.31.5 ROLLOUT
// Fixed sample through ordinal 6191. No CUA code or tools are executed.
const [, , base, path] = process.argv
const old: typeof candidate = await import(resolve(base, 'src/cli.ts'))
const rows: string[] = []
for (const line of (await Bun.file(path).text()).split('\n')) {
  if (!line.slice(0, 400).includes('"namespace":"mcp__cua_repl"')) continue
  const row = JSON.parse(line)
  if (row.ordinal > 6191) break
  const p = row.payload
  if (row.type === 'response_item' && p.type === 'function_call' && p.namespace === 'mcp__cua_repl' && p.name === 'js')
    rows.push(line)
}
assert.equal(rows.length, 41)
function replay(api: typeof candidate, report = false) {
  const parse = api.codexActivityParser(path)
  const events: ReturnType<typeof parse> = []
  let matched = 0
  for (const line of rows) {
    const row = JSON.parse(line)
    const batch = parse(row)
    events.push(...batch)
    const frame = api.renderActivity('Working', events, true)
    if (report) {
      assert.equal(batch.length, 1)
      const title = JSON.parse(row.payload.arguments).title
      if (batch[0].label === title) matched++
      if (api === candidate && (row.ordinal === 6106 || row.ordinal === 6131))
        assert.equal(batch[0].label, 'Run automation') // absent title or domain
      assert(frame.length <= 4096)
      if (row.ordinal <= 5918 || row.ordinal === 5964) console.log(row.ordinal, frame.split('\n').at(-1))
    }
  }
  const final = api.renderActivity('Working', events, false)
  if (report) {
    assert.equal(final, 'Worked for 1s')
    console.log({ rows: rows.length, matched, final })
    if (api === candidate) assert.equal(matched, rows.length - 2)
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
