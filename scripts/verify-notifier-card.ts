// bun scripts/verify-notifier-card.ts /absolute/old/src/cli.ts /new/output
// Real bridge processes, loopback-only fake fleet/SSE + Telegram HTTP. No models.
import type { FleetNotice } from '../src/fleetClient.ts'
import { strict as assert } from 'node:assert'
import { mkdirSync, writeFileSync, appendFileSync, readFileSync, existsSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'

const [old, outArg] = process.argv.slice(2)
assert(old && outArg && existsSync(old), 'expected baseline cli.ts and new output directory')
const out = resolve(outArg)
mkdirSync(out, { mode: 0o700 })
const write = (file: string, obj: unknown) => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, typeof obj === 'string' ? obj : JSON.stringify(obj), { mode: 0o600 })
}
const until = async (label: string, fn: () => boolean, ms = 8000) => {
  const deadline = Date.now() + ms
  while (!fn()) {
    if (Date.now() > deadline) throw Error('timeout: ' + label)
    await Bun.sleep(25)
  }
}
const id = 'nu-066930e8-7759-4672-bcec-436589e90d42'
const second = 'nu-b71523ae-1c35-4a19-b7e7-085ca4716341'
const fixture = 'PRIVATE_FIXTURE_DO_NOT_RENDER'
const bot = { id: 7, is_bot: true, first_name: 'Service', username: 'fixture_bot' }
const ok = (result: unknown) => Response.json({ ok: true, result })
async function verify(cli: string, before: boolean) {
  const home = join(out, before ? 'before' : 'after'),
    root = join(home, 'root'),
    cwd = join(home, 'owner')
  const journal = join(home, 'journal.jsonl')
  const record = (event: string, data: object = {}) =>
    appendFileSync(journal, JSON.stringify({ ts: Date.now(), event, ...data }) + '\n')
  let createdMs = 0
  const notice = (revision: number, waiting: number, incident = id) => ({
    id: incident,
    kind: 'notifier-undelivered',
    audience: 'owner',
    runtime: 'notifier',
    personality: 'notifier',
    errorType: 'undelivered',
    summary: fixture,
    content: fixture,
    count: revision,
    createdMs,
    lastMs: Date.now(),
    expiresMs: waiting ? 8640000000000000 : Date.now() + 86400000,
    revision,
    recovered: !waiting,
    unclassified: revision === 1 ? 1 : 0,
    counts: { waiting, unknown: 0, expired: 0, accepted: revision >= 102 ? 101 - waiting : 0, extra: fixture },
  })
  let board: FleetNotice[] = []
  let stream: ReadableStreamDefaultController<Uint8Array> | undefined
  let snapshots = 0,
    reads = 0,
    polls = 0
  const api: { method: string; text: string; message: number }[] = []
  let delay = 600
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname
      if (path === '/fleet/v1/events')
        return new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              stream = c
              c.enqueue(new TextEncoder().encode(': connected\n\n'))
            },
          }),
          { headers: { 'Content-Type': 'text/event-stream' } },
        )
      if (path === '/fleet/v1/notices') {
        snapshots++
        record('snapshot', { revs: board.map((n) => n.revision) })
        return Response.json({ notices: board })
      }
      if (path.startsWith('/fleet/v1/notices/')) {
        const item = board.find((n) => n.id === path.split('/').pop())
        reads++
        record('get', { revision: item?.revision })
        return item ? Response.json({ notice: item }) : new Response('', { status: 404 })
      }
      if (path.startsWith('/fleet/')) return Response.json({})
      if (!path.startsWith('/bot7:fixture/')) return new Response('', { status: 403 })
      const method = path.split('/').pop()!
      if (method === 'getMe') return ok(bot)
      if (method === 'getUpdates') {
        polls++
        await Bun.sleep(150)
        return ok([])
      }
      if (method === 'deleteWebhook' || method === 'setMyCommands') return ok(true)
      if (method !== 'editMessageText' && method !== 'sendMessage') return new Response('', { status: 404 })
      const body = await req.json()
      assert.equal(String(body.chat_id), '42')
      const message = body.message_id ?? 101 + api.length
      const row = { method, text: body.text, message }
      api.push(row)
      record('telegram', row)
      if (method === 'sendMessage') await Bun.sleep(delay)
      return ok({ message_id: message, text: body.text, chat: { id: 42, type: 'private' }, date: 1 })
    },
  })
  const base = server.url.origin
  write(join(root, 'state/iapeer/router.json'), { tcp: base + '/mcp', fleet: 1 })
  write(
    join(root, 'runtimes/telegram/bots/fixture_bot/.env'),
    'TELEGRAM_BOT_TOKEN=7:fixture\nTELEGRAM_BOT_ROLE=approval\n',
  )
  write(join(cwd, '.iapeer/peer-profile.json'), {
    personality: 'owner',
    runtime: 'telegram',
    runtimes: ['telegram'],
    intelligence: 'natural',
    interfaces: { telegram: { user_id: '42' } },
  })
  write(join(root, 'peers-profiles.json'), { version: 1, peers: [] })
  const preload = join(home, 'local.ts')
  write(
    preload,
    `
    const send=globalThis.fetch
    globalThis.fetch=(input,init)=>{
      const u=new URL(input instanceof Request?input.url:input)
      const base=${JSON.stringify(base)}
      if(u.origin===base)return send(input,{...init,redirect:'error'})
      if(u.origin!=='https://api.telegram.org'||!u.pathname.startsWith('/bot7:fixture/'))throw Error('non-fixture URL')
      return send(base+u.pathname,{...init,redirect:'error'})
    }
  `,
  )
  let proc: ReturnType<typeof Bun.spawn> | undefined
  let generation = 0
  const boot = async () => {
    const oldSnapshots = snapshots,
      oldPolls = polls
    stream = undefined
    const stderr = join(home, 'bridge-' + ++generation + '.log')
    proc = Bun.spawn([process.execPath, '--preload', preload, cli, 'run'], {
      cwd,
      env: {
        PATH: process.env.PATH,
        HOME: home,
        IAPEER_ROOT: root,
        IAPEER_PORT: String(server.port),
        TELEGRAM_APPROVAL: '0',
        TELEGRAM_NOTICES: '1',
        TELEGRAM_RUNTIME_IAP_BIN: '/usr/bin/false',
        TELEGRAM_OUTBOUND_TIMEOUT_MS: '1400',
      },
      stdin: 'pipe',
      stdout: 'ignore',
      stderr: Bun.file(stderr),
    })
    record('boot', { generation, pid: proc.pid })
    await until('bridge polling + SSE + GET', () => polls > oldPolls && !!stream && snapshots >= oldSnapshots + 2)
  }
  const stop = async () => {
    if (proc) {
      proc.kill('SIGKILL')
      await proc.exited
      proc = undefined
    }
  }
  const hint = (incident = id) =>
    stream!.enqueue(
      new TextEncoder().encode(
        'data: ' +
          JSON.stringify({
            src: 'notices',
            ev: 'notice-raised',
            kind: board.find((n) => n.id === incident)?.kind,
            id: incident,
            summary: fixture,
          }) +
          '\n\n',
      ),
    )
  try {
    await boot()
    createdMs = Date.now()
    board = [notice(1, 1)]
    hint()
    await until('first send', () => api.length === 1)
    // In-flight send: flood hints, then let an older snapshot race a newer one.
    for (let i = 2; i <= 101; i++) {
      board = [notice(i, i)]
      hint()
    }
    if (before) {
      await Bun.sleep(1000)
      board = [notice(102, 0)]
      hint()
      await Bun.sleep(3500)
      assert.equal(api.length, 1)
      assert(api[0]!.text.includes(fixture))
    } else {
      await until('coalesced edit', () => api.length >= 2)
      assert.equal(api[1]!.message, 101)
      assert(api[0]!.text.includes('Из них с неустановленной причиной: 1'))
      assert(api[1]!.text.includes('Из них с неустановленной причиной: 0'))
      assert(api[1]!.text.includes('доставки: 101'))
      assert(reads <= 4)
      board = [notice(20, 20)]
      hint()
      await Bun.sleep(400)
      // No SSE: wait for the real 60 s periodic safety net. No clock patch.
      board = [notice(102, 5)]
      await until('missed hint recovery', () => api.some((r) => r.text.includes('доставки: 5')), 67000)
      assert.equal(api.length, 3)
      await stop()
      board = [notice(103, 0)]
      await boot()
      await until('offline recovery edited on restart', () => api.length >= 4)
      assert(api[3]!.text.includes('восстановлена'))
      // An observed HTTP request is not yet a committed Telegram receipt.
      await until('recovery receipt', () =>
        readFileSync(join(home, 'bridge-2.log'), 'utf8').includes('notice.incident.edited'),
      )
      assert(api.every((r) => r.message === 101))
      assert.equal(api.filter((r) => r.method === 'sendMessage').length, 1)
      await stop()
      await boot()
      hint()
      await Bun.sleep(450)
      assert.equal(api.length, 4)
      // A server accepted a send, but its response arrives after the deadline.
      delay = 2900
      board.push(notice(1, 7, second))
      hint(second)
      await until('ambiguous send', () => api.length === 5)
      await until('uncertain fence', () =>
        readFileSync(join(home, 'bridge-3.log'), 'utf8').includes('incident.send-unconfirmed'),
      )
      await stop()
      board[1] = notice(2, 8, second)
      await boot()
      hint(second)
      await Bun.sleep(3200)
      assert.equal(api.length, 5, 'ambiguous send was retried')
      // A missed audit gap has a stable id but no counters. Push exactly once.
      delay = 0
      const gap = 'gap-047fdbf9-8a8e-4e8f-ba40-6addc306e912'
      const { counts, recovered, unclassified, ...fields } = notice(1, 1, gap)
      board.push({ ...fields, kind: 'delivery-audit-gap', errorType: 'audit_gap', expiresMs: createdMs + 86400000 })
      await stop()
      await boot()
      await until('gap card', () => api.length === 6)
      assert(api[5]!.text.includes('Пробел в журнале'))
      for (let i = 0; i < 20; i++) hint(gap)
      await Bun.sleep(350)
      await stop()
      await boot()
      hint(gap)
      await Bun.sleep(400)
      assert.equal(api.length, 6, 'gap notice duplicated on restart')
      const ms = 'ms-0763ce89-5113-4a2d-b1ab-f8b2bcaf3318'
      const silent = { ...fields, id: ms, kind: 'monitor-silent', errorType: 'monitor_silent', recovered: false }
      board.push(silent)
      for (let i = 0; i < 20; i++) hint(ms)
      await until('monitor silent', () => api.length === 7)
      assert.equal(api[6]!.text, 'Журнал iapeer-monitor не обновляется более 10 минут или недоступен')
      await until('silent receipt', () => readFileSync(join(home, 'bridge-6.log'), 'utf8').includes(ms))
      await stop()
      board[board.length - 1] = { ...silent, revision: 2, recovered: true, expiresMs: Date.now() + 86400000 }
      await boot()
      await until('monitor restored', () => api.length === 8)
      assert.equal(api[7]!.method, 'editMessageText')
      assert.equal(api[7]!.message, api[6]!.message)
      assert.equal(api[7]!.text, 'Журнал iapeer-monitor снова обновляется')
      await until('restored receipt', () => readFileSync(join(home, 'bridge-7.log'), 'utf8').includes(ms))
      await stop()
      await boot()
      hint(ms)
      await Bun.sleep(400)
      assert.equal(api.length, 8, 'monitor duplicate after restore')
      assert(!JSON.stringify(api).includes(fixture))
    }
    // Ordinary notices retain the existing one-shot and history semantics.
    const all = api.length
    delay = 0
    const now = Date.now()
    board.push({
      id: 'n1',
      kind: 'peer-mute',
      personality: 'example',
      runtime: 'claude',
      errorType: 'rate_limit',
      summary: 'legacy',
      content: 'legacy-verbatim',
      createdMs: now,
      lastMs: now,
      expiresMs: now + 60000,
      count: 1,
    })
    hint('n1')
    hint('n1')
    await until('legacy sent', () => api.length === all + 1)
    assert(api[all]!.text.includes('legacy-verbatim'))
    await Bun.sleep(200)
    await stop()
    await boot()
    hint('n1')
    await Bun.sleep(350)
    assert.equal(api.length, all + 1, 'legacy notice replayed')
    const report = { before, reads, snapshots, polls, generation, api }
    write(join(home, 'result.json'), report)
    console.log(JSON.stringify(report))
  } finally {
    await stop()
    server.stop(true)
  }
}
await verify(resolve(old), true)
await verify(join(import.meta.dir, '../src/cli.ts'), false)
