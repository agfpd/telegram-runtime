import { expect, test } from 'bun:test'
import { CodexRemaining } from '../src/cli.ts'

const now = Math.floor(Date.now() / 1000) * 1000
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
  expect(r.render(now)).toBe('5h 10% · 7d 80%')
  r.observe(sample(week))
  expect(r.render(now)).toBe('7d 80%')
  r.observe(sample(window(300, 100), window(10080, 0)))
  expect(r.render(now)).toBe('5h 0% · 7d 100%')
  r.observe(sample(window(60, 55), window(300, 1.1)))
  expect(r.render(now)).toBe('5h 98.9%')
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
  expect(r.render(now + 1000)).toBe('7d 80%')
  expect(r.render(now + 60000)).toBe('')
})
