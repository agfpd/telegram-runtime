import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { Database } from 'bun:sqlite'
import { Capacity, ExpiredSource, Oversized } from '../src/queueStorage.ts'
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
const store = '00000000-1111-2222-3333-444444444444'
const probe = (maxAccepted = 0, storeId = store) => ({
  code: 0, stdout: JSON.stringify({ version: 2, ready: true, maxAccepted, storeId }),
})
type Cmd = Parameters<typeof Submissions.open>[2]
async function open(path: string, cmd: Cmd, max = 0, observer: Parameters<typeof Submissions.open>[3] = hooks, pages = 256) {
  return (await Submissions.open(path, '2', async args => {
    if (args[1] === '--protocol') return probe(max)
    expect(args.slice(-2)).toEqual(['--store-id', store])
    return cmd(args)
  }, observer, pages))!
}
function snapshot(path: string) {
  const db = new Database(join(path,'queue.sqlite'), { readonly: true })
  try { return db.query('SELECT * FROM inputs ORDER BY seq').all() as any[] }
  finally { db.close() }
}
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

test('migration opt-in, sticky v2, no emergency bypass or counter reset', async () => {
  const path = dir()
  const cmd = async () => probe()
  expect(await Submissions.open(path, undefined, cmd, hooks)).toBeUndefined()
  await expect(Submissions.open(path, '2', async () => probe(1), hooks)).rejects.toThrow()
  const q = await open(path, async () => lost)
  q.save(input)
  q.close()
  for (const mode of ['0', undefined, '2']) {
    const current = (await Submissions.open(path, mode, cmd, hooks))!
    expect(current.seen(input.source)).toBe(true)
    current.close()
  }
  await expect(Submissions.open(path, 'legacy-new-only', cmd, hooks)).rejects.toThrow()
  await expect(Submissions.open(path, '2', async () => probe(1), hooks)).rejects.toThrow()
  await expect(Submissions.open(path, '2', async () => probe(0,store.replace('0','a')), hooks)).rejects.toThrow()
})

test('lost before admission: same UUID, text, filename and bytes after restart; no overtaking', async () => {
  const path = dir()
  const copies: string[][] = []
  const runtimes: string[] = []
  const cmd = async (args: string[]) => {
    if (args.includes('--release')) return reply(args[1], 'delivered')
    if (args[0] === 'submission') return reply(args[1], 'not-accepted', 2, 'unknown-id')
    copies.push([args[3], readFileSync(args[5], 'utf8'), args[6] === '--attachment' ? basename(args[7]) : '', args[6] === '--attachment' ? readFileSync(args[7], 'hex') : ''])
    return copies.length === 1 ? lost : reply(args[3], 'delivered')
  }
  let q = await open(path, cmd)
  const attachment = join(path, 'media.jpg')
  writeFileSync(attachment, Buffer.from([0, 1, 255]))
  q.save({ ...input, attachment })
  q.save({ ...input, source: '7:42:124', message: 'second' })
  rmSync(attachment)
  await advance(q)
  q.close()
  q = await open(path, cmd, 0, { ...hooks, watch: (_, __, ___, d) => { void d.then(rt => runtimes.push(rt!)) } })
  expect(q.save({ ...input, message: 'changed' })).toBe(false)
  await advance(q, 4)
  expect(copies).toHaveLength(3)
  expect(copies[0]).toEqual(copies[1])
  expect(copies[0][0]).toMatch(/^v2:1:[0-9a-f-]{36}$/)
  expect(copies[0][3]).toBe('0001ff')
  expect(copies[2][1]).toBe('second')
  expect(runtimes).toEqual(['codex', 'codex'])
  expect(q.seen(input.source)).toBe(true)
  q.close()
})

test('review allows the same target; capacity does not starve status or release', async () => {
  const calls: string[] = [], path = dir()
  let first = '', full = true
  const q = await open(path, async args => {
    if (args[0] === 'submit') {
      calls.push(args[1])
      if (!first) { first = args[3]; return reply(first, 'review') }
      return full ? reply(args[3],'retryable',5,'capacity') : reply(args[3],'delivered')
    }
    if (args.includes('--release')) full = false
    return reply(args[1],args[1] === first ? 'cancelled' : 'delivered')
  })
  q.save(input)
  q.save({ ...input, source: '7:42:124' })
  q.save({ ...input, source: '8:42:11', target: 'other' })
  await q.tick()
  await q.tick()
  expect(calls).toEqual(['agent','agent'])
  await advance(q,12)
  expect(calls).toEqual(['agent','agent','agent','other'])
  expect(snapshot(path).map(r=>[r.phase,r.released])).toEqual([['cancelled',1],['delivered',1],['delivered',1]])
  q.close()
})

test('restart drains six pending and fresh input past review, without overtaking queued/sending', async () => {
  const path = dir(), admitted: string[] = [], released: string[] = [], warnings: string[] = []
  const receipts: (string | undefined)[] = []
  let checks = 0, resolveReview = false, outstanding = '', step = 0, overtakes = 0
  const observer = {
    ...hooks,
    warn(_: string, id: string, phase: string) { warnings.push(phase + ':' + id) },
    watch(_: string, __: string, ___: string, delivery: Promise<string | undefined>) {
      void delivery.then(rt => receipts.push(rt))
    },
  }
  const cmd: Cmd = async args => {
    if (args[0] === 'submit') {
      if (outstanding) overtakes++
      admitted.push(args[3])
      if (admitted.length === 1) return reply(args[3], 'review', 0, 'native-unconfirmed')
      outstanding = args[3]
      step = 0
      return reply(outstanding, 'queued')
    }
    const id = args[1]
    if (args.includes('--release')) released.push(id)
    else if (id === admitted[0]) {
      checks++
      if (!resolveReview) return reply(id, 'review')
    } else {
      if (id !== outstanding) overtakes++
      if (!step++) return reply(id, 'sending')
      outstanding = ''
    }
    return reply(id, 'delivered')
  }
  let q = await open(path, cmd, 0, observer, 512)
  q.save(input)
  await q.tick()
  const save = (n: number) => q.save({ ...input, source: '7:42:' + (123 + n), updateId: 123 + n })
  for (let i = 1; i <= 6; i++) save(i)
  q.close()
  q = await open(path, cmd, 1, observer, 512)
  expect(save(7)).toBe(true)
  expect(save(0)).toBe(false)
  const expected = snapshot(path).map((r,i) => i ? 'v2:' + (i+1) + ':' + r.id : r.id)
  await advance(q, 60)
  expect(admitted).toEqual(expected)
  expect(overtakes).toBe(0)
  expect(checks).toBeGreaterThan(1)
  expect(warnings).toEqual(['review:' + expected[0]])
  expect(receipts).toEqual([undefined, ...Array(7).fill('codex')])
  expect(released).toEqual(expected.slice(1))
  expect(snapshot(path)[0]).toMatchObject({ phase: 'review', released: 0 })
  resolveReview = true
  await advance(q, 4)
  expect(released).toEqual([...expected.slice(1), expected[0]])
  expect(snapshot(path).every(r => r.released === 1)).toBe(true)
  expect(receipts).toHaveLength(8)
  q.close()
})

test('lost release and then expired are safe; preserved rejection also releases', async () => {
  const path = dir()
  let attempts = 0
  const cmd: Cmd = async args => {
    if (args[0] === 'submit') return reply(args[3],'not-accepted',2,'invalid-target')
    expect(args.includes('--release')).toBe(true)
    return ++attempts === 1 ? lost : reply(args[1],'expired',4)
  }
  let q = await open(path, cmd)
  q.save(input)
  await advance(q,2)
  expect(snapshot(path)[0]).toMatchObject({phase:'rejected', released:0})
  q.close()
  q = await open(path, cmd, 1)
  await advance(q,2)
  expect(snapshot(path)[0]).toMatchObject({phase:'rejected', released:1})
  expect(q.save(input)).toBe(false)
  q.close()
  await expect(open(path,cmd,0)).rejects.toThrow()
})

test('impossible expired or sequence mismatch stops instead of changing the request ID', async () => {
  for (const code of [4,6]) {
    const path = dir()
    let sends = 0
    const q = await open(path, async args => {
      sends++
      return reply(args[3],code === 4 ? 'expired' : 'blocked',code)
    })
    q.save(input)
    await advance(q,4)
    expect(sends).toBe(1)
    expect(()=>q.save({...input,source:'7:42:124'})).toThrow()
    expect(snapshot(path)[0].phase).toBe('uncertain')
    q.close()
    await expect(open(path, async () => lost)).rejects.toThrow()
  }
})

test('full of protected jobs: no admission, then completion, release and recovery', async () => {
  const path = dir()
  const q = await open(path, async a => reply(a[0] === 'submit' ? a[3] : a[1],'delivered'))
  for (let i=1; i<=4; i++) q.save({...input, source:'7:42:'+i})
  expect(()=>q.save(input)).toThrow(Capacity)
  expect(q.seen(input.source)).toBe(false)
  await advance(q,10)
  expect(q.save(input)).toBe(true)
  expect(()=>q.save({...input,source:'7:42:555',message:'x'.repeat(16001)})).toThrow(Oversized)
  q.close()
})

test('pressure fences expired sources but exact protected records beat the fence', async () => {
  const path = dir()
  const q = await open(path, async a => {
    const id = a[0] === 'submit' ? a[3] : a[1]
    return id.startsWith('v2:1:') ? reply(id,'review') : reply(id,'delivered')
  })
  const attachment = join(path,'file.bin')
  writeFileSync(attachment, Buffer.alloc(450000))
  q.save({...input, source:'7:42:1',target:'held',attachment})
  await q.tick()
  for (let i=2;i<=10;i++) {
    q.save({...input, source:'7:42:'+i})
    await q.tick()
    await q.tick()
  }
  expect(() => q.save({...input,source:'7:42:11',attachment})).toThrow(Capacity)
  expect(q.seen('7:42:1')).toBe(true)
  expect(()=>q.seen('7:42:2')).toThrow(ExpiredSource)
  expect(q.seen('7:43:2')).toBe(false)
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

test('parallel media requests share one ingest slot; release it on error', async () => {
  const q = await open(dir(), async () => lost)
  const gate = Promise.withResolvers<void>()
  const order: number[] = []
  const first = q.stage(async () => { order.push(1); await gate.promise; throw Error('download') })
  const second = q.stage(async () => { order.push(2) })
  await Bun.sleep(5)
  expect(order).toEqual([1])
  gate.resolve()
  await expect(first).rejects.toThrow('download')
  await second
  expect(order).toEqual([1,2])
  q.close()
})

test('SQLite FULL rolls back the source and keeps the previously admitted head', async () => {
  const path = dir()
  const q = await open(path, async a => reply(a[0] === 'submit' ? a[3] : a[1], 'delivered'))
  q.save(input)
  const db = (q as any).db as Database
  const { page_count } = db.query('PRAGMA page_count').get() as {page_count:number}
  db.exec('PRAGMA max_page_count='+page_count)
  const next = {...input,source:'7:42:124',message:'x'.repeat(16000)}
  expect(() => q.save(next)).toThrow(/full/i)
  expect(q.seen(next.source)).toBe(false)
  expect(q.seen(input.source)).toBe(true)
  db.exec('PRAGMA max_page_count=256')
  await advance(q,2)
  expect(snapshot(path)[0]).toMatchObject({phase:'delivered',released:1})
  expect(q.save(next)).toBe(true)
  q.close()
})
