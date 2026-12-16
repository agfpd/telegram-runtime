import { test, expect } from 'bun:test'
import { activityDraft, appendActivityFooter } from '../src/activityDraft.ts'
import { chunkFormatted, formatOutbound } from '../src/outboundFormat.ts'

test('footer never changes chunk count or styled spans, fits the plain fallback too', () => {
  const chunks = chunkFormatted(formatOutbound('a'.repeat(4095) + ' **bold**'))
  const saved = structuredClone(chunks)
  appendActivityFooter(chunks, 'Codex · 33s', 4096)
  expect(chunks.length).toBe(2)
  expect(chunks[0]).toEqual(saved[0])
  expect(chunks[1].entities).toEqual(saved[1].entities)
  expect(chunks[1].text).toBe('bold\n\nCodex · 33s')
  for (const text of ['', 'x'.repeat(4096), 'x'.repeat(4069) + ' [link](https://example.org/path)']) {
    const full = chunkFormatted(formatOutbound(text))
    const before = structuredClone(full)
    appendActivityFooter(full, 'Codex · 33s', 4096)
    expect(full).toEqual(before)
  }
})

test('draft refresh precedes expiry, pause cancels pending draft without waiting', async () => {
  const signals: AbortSignal[] = []
  const draft = activityDraft({ api: {
    async sendMessageDraft(...args: any[]) { signals.push(args[4]); return true },
  } } as any, '123', () => {})
  draft.show('Working', 1000)
  await Promise.resolve()
  expect(draft.ready(20999, false)).toBe(false)
  expect(draft.ready(21000, false)).toBe(true)
  draft.show('Working', 21000)
  const resume = draft.pause()
  expect(signals[1].aborted).toBe(true)
  expect(draft.ready(22000, true)).toBe(false)
  resume()
  expect(draft.ready(22000, true)).toBe(true)
})
