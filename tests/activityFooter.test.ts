import { test, expect } from 'bun:test'
import { appendActivityFooter } from '../src/activityFooter.ts'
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
