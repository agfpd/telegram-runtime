import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { classify, Submissions } from '../src/submission.ts'
import { createPollingCursor } from '../src/pollingSupervisor.ts'
import { Bot } from 'grammy'

const dirs: string[] = []
const dir = () => {
  const d = join(mkdtempSync(join(tmpdir(), 'tg-submission-')), 'queue')
  dirs.push(join(d, '..'))
  return d
}
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
const hooks = { log() {}, watch() {}, warn() {} }
const input = { source: '7:42:123', updateId: 123, bot: 'bot', target: 'agent', message: 'original' }
const reply = (requestId: string, state: string, code = 0, reason?: string) =>
  ({ code, stdout: JSON.stringify({ requestId, state, reason, runtime: 'codex' }) })
const ready = { code: 0, stdout: '{"version":1,"ready":true}' }
const lost = { code: 1, stdout: '' }
const advance = async (q: Submissions, n = 1) => {
  while (n--) await q.tick(Date.now() + 60000)
}

test('strict result requires matching UUID, exit and state', () => {
  for (const out of [lost, { code: 0, stdout: 'ok=true' }, reply('wrong', 'delivered'),
    reply('x', 'delivered', 1), reply('x', 'not-accepted', 2, 'unknown-id'), reply('x', 'new-state')]) {
    expect(classify(out, 'x', true)).toBe('unknown')
  }
  expect(classify(reply('x', 'conflict', 3), 'x', true)).toBe('conflict')
  expect(classify(reply('x', 'not-accepted', 2, 'invalid-input'), 'x', true)).toBe('rejected')
})

test('opt in, sticky restart without CLI, emergency legacy skips old sources', async () => {
  const path = dir()
  const calls: string[][] = []
  const cmd = async (a: string[]) => { calls.push(a); return calls.length === 1 ? ready : lost }
  expect(await Submissions.open(path, undefined, cmd, hooks)).toBeUndefined()
  expect(calls).toEqual([])
  let q = (await Submissions.open(path, '1', cmd, hooks))!
  expect(q.save(input)).toBe(true)
  q.close()
  q = (await Submissions.open(path, 'legacy-new-only', cmd, hooks))!
  expect(q.seen(input.source)).toBe(true)
  expect(q.save(input)).toBe(false)
  await advance(q)
  expect(calls).toEqual([['submission', '--protocol']])
  q.close()
  q = (await Submissions.open(path, '0', cmd, hooks))!
  await advance(q, 3)
  expect(calls.map(c => c[0])).toEqual(['submission', 'submit', 'submission', 'submission'])
  expect(calls[2][1]).toBe(calls[1][3])
  q.close()
})

test('lost before admission: same UUID, text, filename and bytes after restart; no overtaking', async () => {
  const path = dir()
  const copies: string[][] = []
  const runtimes: string[] = []
  const cmd = async (args: string[]) => {
    if (args[0] === 'submission') return reply(args[1], 'not-accepted', 2, 'unknown-id')
    copies.push([args[3], readFileSync(args[5], 'utf8'), args[7] && basename(args[7]), args[7] && readFileSync(args[7], 'hex')])
    return copies.length === 1 ? lost : reply(args[3], 'delivered')
  }
  let q = new Submissions(path, cmd, hooks)
  const attachment = join(path, 'media.jpg')
  writeFileSync(attachment, Buffer.from([0, 1, 255]))
  q.save({ ...input, attachment })
  q.save({ ...input, source: 'next', message: 'second' })
  rmSync(attachment)
  await advance(q)
  q.close()
  q = new Submissions(path, cmd, { ...hooks, watch: (_, __, ___, d) => { void d.then(rt => runtimes.push(rt!)) } })
  expect(q.save({ ...input, message: 'changed' })).toBe(false)
  await advance(q, 4)
  expect(copies).toHaveLength(3)
  expect(copies[0]).toEqual(copies[1])
  expect(copies[0][0]).toMatch(/^[0-9a-f-]{36}$/)
  expect(copies[0][3]).toBe('0001ff')
  expect(copies[2][1]).toBe('second')
  expect(runtimes).toEqual(['codex', 'codex'])
  expect(q.seen(input.source)).toBe(true)
  q.close()
})

test('accepted, missing and review never resubmit; unrelated target progresses; explicit cancellation releases head', async () => {
  const calls: string[] = [], warnings: string[] = []
  const states = ['missing', 'review', 'review', 'cancelled']
  const q = new Submissions(dir(), async args => {
    if (args[0] === 'submit') {
      calls.push(args[1])
      return reply(args[3], calls.length === 1 ? 'queued' : 'delivered')
    }
    const state = states.shift()!
    return state === 'missing' ? reply(args[1], 'not-accepted', 2, 'unknown-id') : reply(args[1], state)
  }, { ...hooks, warn: (_, __, phase) => warnings.push(phase) })
  q.save(input)
  q.save({ ...input, source: 'second' })
  q.save({ ...input, source: 'other', target: 'other' })
  await advance(q, 5)
  expect(calls).toEqual(['agent', 'other'])
  expect(warnings).toEqual(['review'])
  await advance(q, 2)
  expect(calls).toEqual(['agent', 'other', 'agent'])
  expect(warnings).toEqual(['review', 'cancelled'])
  q.close()
})

test('real grammY stop confirm and replacement cannot ACK in-flight attachment', async () => {
  const offsets: number[] = []
  const cursor = createPollingCursor(() => true)
  const make = () => {
    const bot = new Bot('7:fake', { client: { fetch: (async (_url, init) => {
      const payload = JSON.parse(String(init?.body))
      offsets.push(payload.offset)
      return Response.json({ ok: true, result: [] })
    }) as typeof fetch }, botInfo: { id: 7, is_bot: true, username: 'test_bot', first_name: 'Test' } as any })
    cursor.install(bot)
    return bot
  }
  const bot = make()
  const gate = Promise.withResolvers<void>()
  bot.use(() => gate.promise)
  const pending = bot.handleUpdate({ update_id: 45 })
  await bot.api.getUpdates({ offset: 46, limit: 1 })
  const replacement = make()
  await replacement.api.getUpdates({ offset: 1 })
  expect(offsets).toEqual([45, 1])
  gate.resolve()
  await pending
  await replacement.api.getUpdates({ offset: 1 })
  expect(offsets.at(-1)).toBe(46)
})
