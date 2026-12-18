import { test, expect } from 'bun:test'
import { CodexRemaining, renderActivity } from '../src/cli.ts'

const event = (type: string, data = {}) => ({ type: 'event_msg', timestamp: new Date().toISOString(), payload: { type, ...data } })
const usage = (input_tokens: unknown, model_context_window?: unknown) =>
  event('token_count', { info: { last_token_usage: { input_tokens }, model_context_window } })
const turn = (turn_id: string, model: string, effort?: string, cwd = '/work') =>
  ({ type: 'turn_context', payload: { turn_id, cwd, model, effort } })
function footer(...rows: unknown[]) {
  const r = CodexRemaining.snapshot(rows, '/work')
  return renderActivity('', [], false, r.context, 'codex', r.model)
}

test('round independently; capacity is never borrowed even for identical prompt sizes', () => {
  const first = usage(194500, 272499)
  expect(footer(first)).toBe('Codex · 195k/272k')
  expect(footer(first, usage(194500, 300500))).toBe('Codex · 195k/301k')
  for (const cap of [undefined, 0, -1, '272000', 194499, 200000.5, 2 ** 53]) {
    expect(footer(first, usage(194500, cap))).toBe('Codex · 195k')
  }
  expect(footer(usage(194499), usage(undefined, 272000))).toBe('Codex · 194k')
  expect(footer(usage('195000', 272000))).toBe('Codex')
})

test('turn boundaries, model switches, missing fields and untrusted identifiers', () => {
  const first = [event('task_started', { turn_id: 'a' }), turn('a', 'sample-6', 'medium'), usage(215970, 258400)]
  expect(footer(...first)).toBe('Codex · 216k/258k · sample-6 · medium')
  expect(footer(...first, turn('a', 'new'))).toBe('Codex · new')
  expect(footer(...first, event('task_started', { turn_id: 'b' }), turn('a', 'old'))).toBe('Codex')
  expect(footer(...first, event('turn_aborted'))).toBe('Codex')
  expect(footer(...first, turn('a', 'other', 'low', '/foreign'))).toBe('Codex')
  expect(footer(...first, turn('a', 'sk-secret', 'high\ntext'))).toBe('Codex')
  expect(footer(...first, turn('a', 'leak\ntext', 'low'))).toBe('Codex · low')
})
