import { test, expect } from 'bun:test'
import { signature, signatureSuffix, signedChunks } from '../src/activityFooter.ts'
import { formatOutbound } from '../src/outboundFormat.ts'

test('every chunk has an unstyled signature, including a formerly full chunk', () => {
  const body = formatOutbound('**' + 'a'.repeat(4096) + '**')
  const suffix = '\n────────\nCodex'
  const chunks = signedChunks(body, 'Codex')
  expect(chunks).toHaveLength(2)
  for (const chunk of chunks) {
    expect(chunk.text.length).toBeLessThanOrEqual(4096)
    expect(chunk.text.endsWith('\n────────\nCodex')).toBe(true)
    expect(chunk.entities).toEqual([{ type: 'bold', offset: 0, length: chunk.text.length - suffix.length }])
  }
  expect(chunks.map(c => c.text.slice(0, -suffix.length)).join('')).toBe(body.text)
  expect(signedChunks(formatOutbound(''), 'Codex')).toEqual([])
  expect(signedChunks(body, '')).toEqual([body])
})

test('outbound CLI signs for arbitrary natural Telegram recipients only', async () => {
  const p = Bun.spawn([process.execPath, 'scripts/proof-sender-footer.ts'], { stdout: 'pipe', stderr: 'pipe' })
  const [code, output, errors] = await Promise.all([p.exited, new Response(p.stdout).text(), new Response(p.stderr).text()])
  if (code !== 0) throw Error(errors)
  expect(output).toContain('river natural 202 17 OK')
  expect(output).toContain('machine artificial 303 17 OK')
}, 30000)

test('plain URL expansion preserves payload and signs each retry chunk', async () => {
  const { sendChunkResilient } = await import('../src/cli.ts')
  const { GrammyError } = await import('grammy')
  const sent: string[] = []
  const bot = { api: { async sendMessage(_: string, text: string, opts: any) {
    if (opts.entities.length) throw new GrammyError('bad', { ok: false, error_code: 400, description: 'invalid' }, 'sendMessage', {})
    sent.push(text)
    return { message_id: sent.length, text }
  } } }
  const url = 'https://example.org/' + 'q'.repeat(150)
  const body = 'x'.repeat(4000) + ' [link](' + url + ')'
  const [chunk] = signedChunks(formatOutbound(body), 'Codex')
  const ids: number[] = []
  const last = await sendChunkResilient(bot as any, '123', chunk, {
    chunk: 1, of: 1, summary: 'Codex', attach: receipt => ids.push(receipt.id),
  })
  expect([...ids, last.id]).toEqual([1, 2])
  expect(sent.length).toBe(2)
  expect(sent.every(t => t.length <= 4096 && t.endsWith('\n────────\nCodex'))).toBe(true)
  expect(sent.map(t => t.slice(0, -signatureSuffix('Codex').length)).join(' ')).toContain(url)
})

test('/activity persists both surfaces across restarts without muting typing or another bot', async () => {
  const p = Bun.spawn([process.execPath, 'scripts/proof-activity-switch.ts'], { stdout: 'pipe', stderr: 'pipe' })
  const [code, output, errors] = await Promise.all([p.exited, new Response(p.stdout).text(), new Response(p.stderr).text()])
  if (code !== 0) throw Error(errors)
  expect(output).toContain('start false typing=yes; stream false signature false')
  expect(output).toContain('start true typing=yes; stream true signature true')
}, 30000)

test('signature has no empty lines or dangling separators for partial metrics', () => {
  const limits = '7d 23% ↻ 22.12 09:10'
  const size = { used: 43999, capacity: 258400 }
  const full = signature('Codex', 'sample-6 · medium', size, limits)
  expect(signatureSuffix(full)).toBe('\n────────\nCodex · sample-6 · medium\n44k/258k · ' + limits)
  expect(signature('Codex', '', null, limits)).toBe('Codex\n' + limits)
  expect(signature('Codex', 'sample', null, '')).toBe('Codex · sample')
  expect(signature('Codex', '', 44000, '')).toBe('Codex\n44k')
  expect(signature('Codex', '', null, '')).toBe('Codex')
  expect(signatureSuffix('')).toBe('')
})
