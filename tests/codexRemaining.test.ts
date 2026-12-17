import { expect, test } from 'bun:test'
import { CodexRemaining } from '../src/cli.ts'

const now = Date.parse('2025-12-17T11:28:00Z')
const window = (window_minutes: number, used_percent: number) =>
  ({ window_minutes, used_percent, resets_at: now / 1000 + 120 })
const week = window(10080, 20)
const short = window(300, 90)
function sample(primary: unknown, secondary: unknown = null, limit_id = 'codex', time = now) {
  return { timestamp: new Date(time).toISOString(), type: 'event_msg',
    payload: { type: 'token_count', rate_limits: { limit_id, primary, secondary } } }
}
function reader(text = 'hello', owner = 'owner') {
  const r = new CodexRemaining({ owner, text })
  r.observe({ type: 'response_item', payload: { type: 'message', role: 'user', content: [
    { type: 'input_text', text: '<iap from="owner" runtime="telegram"><msg>hello</msg></iap>' },
  ] } })
  return r
}

test('duration, not slot; only present windows, in short-first order', () => {
  const r = reader()
  r.observe(sample(week, short))
  expect(r.render(now)).toBe('5h 10% ↻ 14:30 · 7d 80% ↻ 14:30')
  r.observe(sample(week))
  expect(r.render(now)).toBe('7d 80% ↻ 14:30')
  r.observe(sample(window(300, 100), window(10080, 0)))
  expect(r.render(now)).toBe('5h 0% ↻ 14:30 · 7d 100% ↻ 14:30')
  r.observe(sample(window(60, 55), window(300, 1.1)))
  expect(r.render(now)).toBe('5h 98.9% ↻ 14:30')
})

test('no cross-inbound, cross-bucket or cross-turn fallback', () => {
  for (const r of [reader('other'), reader('hello', 'other'), new CodexRemaining({ owner: 'owner', text: 'hello' })]) {
    r.observe(sample(week))
    expect(r.render(now)).toBe('')
  }
  const r = reader()
  for (const bad of [sample(week, short, 'other'), sample(week, week), sample(window(300, -1)),
    sample(window(300, 101)), sample({ ...week, used_percent: '20' }), sample({ ...week, resets_at: null }),
    sample(null), sample(week, null, 'codex', now - 1), sample(week, null, 'codex', now + 60000)]) {
    r.observe(sample(week))
    r.observe(bad)
    expect(r.render(now)).toBe('')
  }
  r.observe(sample(week))
  r.observe({ type: 'event_msg', payload: { type: 'task_started' } })
  r.observe(sample(short))
  expect(r.render(now)).toBe('')
})

test('check sample lifetime and individual resets at render, not just ingestion', () => {
  const r = reader()
  r.observe(sample(week, { ...short, resets_at: now / 1000 + 1 }))
  expect(r.render(now + 1000)).toBe('7d 80% ↻ 14:30')
  expect(r.render(now + 60000)).toBe('')
})

test('Moscow midnight across year boundary, not process-local day or 24 hours', () => {
  const r = reader()
  const t = Date.parse('2025-12-31T20:59:45Z')
  r.observe(sample({ ...week, resets_at: t / 1000 + 15 }, { ...short, resets_at: t / 1000 + 10 }, 'codex', t))
  expect(r.render(t)).toBe('5h 10% ↻ 23:59 · 7d 80% ↻ 01.01 00:00')
  expect(r.render(t + 15000)).toBe('')
  r.observe(sample({ ...week, resets_at: t / 1000 + 75 }, null, 'codex', t))
  expect(r.render(t + 16000)).toBe('7d 80% ↻ 00:01')
})

test('UTC midnight within a Moscow day, independently timed reverse slots', () => {
  const t = Date.parse('2025-12-17T23:59:00Z')
  const r = reader()
  r.observe(sample({ ...week, used_percent: 71, resets_at: Date.parse('2025-12-22T06:10:00Z') / 1000 },
    { ...short, used_percent: 40, resets_at: t / 1000 + 120 }, 'codex', t))
  expect(r.render(t)).toBe('5h 60% ↻ 03:01 · 7d 29% ↻ 22.12 09:10')
})
