import { strict as assert } from 'node:assert'
import { resolve } from 'node:path'
import * as now from '../src/cli.ts'

// bun scripts/proof-command-topics.ts /path/to/export-of-v0.31.4 ROLLOUT
const [, , base, path] = process.argv
const old: typeof now = await import(resolve(base, 'src/cli.ts'))
const rows: string[] = []
for (const line of (await Bun.file(path).text()).split('\n')) {
  if (!line.slice(0, 320).includes('"item":{"type":"CommandExecution"')) continue
  rows.push(line)
  if (rows.length === 383) break
}
assert.equal(rows.length, 383)

const namedBefore = new Set<number>()
function run(api: typeof now, report = false) {
  const parse = api.codexActivityParser(path)
  let named = 0, topics = 0, unknown = 0, lost = 0
  for (const line of rows) {
    const obj = JSON.parse(line)
    const events = parse(obj)
    if (report) {
      if (obj.payload.item.parsed_cmd?.every((x: any) => x.type === 'unknown')) unknown++
      if (events.length && !['Команда терминала', 'Shell'].includes(events[0].tool)) {
        named++
        if (api === old) namedBefore.add(obj.ordinal)
      } else if (namedBefore.has(obj.ordinal)) lost++
      if (events[0]?.tool === 'В команде' || events[0]?.tool === 'In command') topics++
      if (obj.ordinal === 3528) console.log(api.renderActivity('Working', events, true))
    }
    api.renderActivity('Working', events, true)
  }
  if (report) console.log({ rows: rows.length, unknown, named, topics, lost })
}
run(old, true)
run(now, true)
const samples = [[], []] as number[][], cpu = [[], []] as number[][]
for (let i = 0; i < 110; i++) {
  for (const k of i % 2 ? [1, 0] : [0, 1]) {
    const t = process.cpuUsage(), start = performance.now()
    run(k ? now : old)
    const ms = performance.now() - start, usage = process.cpuUsage(t)
    if (i < 10) continue
    samples[k].push(ms)
    cpu[k].push((usage.user + usage.system) / 1000)
  }
}
for (const k of [0, 1]) {
  const wall = samples[k].sort((a, b) => a - b)
  console.log(k ? 'after' : 'before', { p50: wall[49], p95: wall[94],
    cpuMedianMs: cpu[k].sort((a, b) => a - b)[49] })
}
