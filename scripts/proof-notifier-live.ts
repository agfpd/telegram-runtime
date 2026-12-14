// bun scripts/proof-notifier-live.ts http://127.0.0.1:PORT /absolute/sandbox [--monitor]
// Fleet is provided by the coordinator. Only the Bot API is simulated here.
import { strict as assert } from 'node:assert'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { renderIncident } from '../src/notifierCard.ts'

const [url, dir, mode] = process.argv.slice(2)
const monitor = mode === '--monitor'
assert(
  dir && isAbsolute(dir) && /^http:\/\/127\.0\.0\.1:[0-9]+\/?$/.test(url!),
  'loopback Fleet URL + absolute sandbox path required',
)
const base = new URL(url!).origin
const home = join(dir, 'telegram-runtime.stand'),
  root = join(home, 'root'),
  cwd = join(home, 'owner')
mkdirSync(home, { mode: 0o700 })
const put = (file: string, obj: unknown) => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, typeof obj === 'string' ? obj : JSON.stringify(obj), { mode: 0o600 })
}
const mark = (suffix: string, body: object) => {
  const path = join(dir, 'telegram-runtime.' + suffix)
  put(path + '.tmp', body)
  renameSync(path + '.tmp', path)
}
const lines = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean) : [])
const gets = join(home, 'fleet.jsonl')
const trace = () =>
  lines(gets).flatMap((s) => {
    try {
      return [JSON.parse(s)]
    } catch {
      return []
    }
  })
put(join(root, 'state/iapeer/router.json'), { tcp: base + '/mcp', fleet: 1 })
put(
  join(root, 'runtimes/telegram/bots/fixture_bot/.env'),
  'TELEGRAM_BOT_TOKEN=7:fixture\nTELEGRAM_BOT_ROLE=approval\n',
)
put(join(cwd, '.iapeer/peer-profile.json'), {
  personality: 'owner',
  runtime: 'telegram',
  runtimes: ['telegram'],
  intelligence: 'natural',
  interfaces: { telegram: { user_id: '42' } },
})
put(join(root, 'peers-profiles.json'), { version: 1, peers: [] })
type Call = { method: string; message_id: number; text: string; ts: number; generation: number }
const calls: Call[] = [],
  pids: number[] = []
let polls = 0
const ok = (result: unknown) => Response.json({ ok: true, result })
const bot = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  idleTimeout: 0,
  async fetch(req) {
    const path = new URL(req.url).pathname
    if (!path.startsWith('/bot7:fixture/')) return new Response('', { status: 403 })
    const method = path.split('/').pop()!
    if (method === 'getMe') return ok({ id: 7, is_bot: true, first_name: 'Fixture', username: 'fixture_bot' })
    if (method === 'deleteWebhook' || method === 'setMyCommands') return ok(true)
    if (method === 'getUpdates') {
      polls++
      await Bun.sleep(125)
      return ok([])
    }
    if (!['sendMessage', 'editMessageText'].includes(method)) return new Response('', { status: 404 })
    const body = await req.json()
    assert.equal(String(body.chat_id), '42')
    const message_id = method === 'sendMessage' ? 101 + calls.length : body.message_id
    calls.push({ method, message_id, text: body.text, ts: Date.now(), generation: pids.length })
    return ok({ message_id, text: body.text, date: 1, chat: { id: 42, type: 'private' } })
  },
})
const preload = join(home, 'local.ts')
put(
  preload,
  `
import {appendFileSync} from 'node:fs'
const send=globalThis.fetch
globalThis.fetch=async (input,init)=>{
 const u=new URL(input instanceof Request?input.url:input)
 if(u.origin===${JSON.stringify(base)} && (init?.method??'GET')==='GET' && u.pathname.startsWith('/fleet/v1/')){
   const r=await send(input,{...init,redirect:'error'})
   appendFileSync(${JSON.stringify(gets)},JSON.stringify({pid:process.pid,ts:Date.now(),status:r.status,path:u.pathname})+'\\n')
   return r
 }
 if(u.origin!=='https://api.telegram.org'||!u.pathname.startsWith('/bot7:fixture/'))throw Error('non-fixture URL')
 return send(${JSON.stringify(bot.url.origin)}+u.pathname,{...init,redirect:'error'})
}
`,
)
let proc: ReturnType<typeof Bun.spawn> | undefined
const stop = async () => {
  if (proc) {
    proc.kill('SIGKILL')
    await proc.exited
    proc = undefined
  }
}
const until = async (label: string, check: () => boolean, ms = 120000) => {
  const end = Date.now() + ms
  while (!check()) {
    if (proc?.exitCode != null) throw Error('bridge exited: ' + proc.exitCode)
    if (Date.now() > end) throw Error('timeout ' + label)
    await Bun.sleep(25)
  }
}
const log = (n: number) => join(home, 'bridge-' + n + '.log')
const receipts = () =>
  pids.flatMap((pid, i) =>
    lines(log(i + 1)).flatMap((line) => {
      if (!line.startsWith('telegram-runtime notice ')) return []
      try {
        const row = JSON.parse(line.slice(line.indexOf('{')))
        return ['notice.incident.sent', 'notice.incident.edited'].includes(row.evt) ? [{ pid, ...row }] : []
      } catch {
        return []
      }
    }),
  )
const boot = async () => {
  const last = polls
  proc = Bun.spawn([process.execPath, '--preload', preload, join(import.meta.dir, '../src/cli.ts'), 'run'], {
    cwd,
    env: {
      PATH: process.env.PATH,
      HOME: home,
      IAPEER_ROOT: root,
      IAPEER_PORT: new URL(base).port,
      TELEGRAM_APPROVAL: '0',
      TELEGRAM_NOTICES: '1',
      TELEGRAM_RUNTIME_IAP_BIN: '/usr/bin/false',
    },
    stdin: 'pipe',
    stdout: 'ignore',
    stderr: Bun.file(log(pids.length + 1)),
  })
  const pid = proc.pid
  pids.push(pid)
  await until(
    'poll + SSE + GET',
    () =>
      polls > last &&
      trace().filter((r) => r.pid === pid && r.path === '/fleet/v1/notices' && r.status === 200).length >= 2 &&
      trace().some((r) => r.pid === pid && r.path === '/fleet/v1/events' && r.status === 200),
    15000,
  )
  await Bun.sleep(150)
}
function observation(n: 1 | 2 | 'gap') {
  const gap = n === 'gap'
  const receipt = receipts().find((r) => r.id.startsWith(gap ? 'gap-' : 'nu-') && r.revision === (gap ? 1 : n))
  if (!receipt) return
  const expected = gap
    ? renderIncident({ id: receipt.id, revision: 1, gap: true })
    : renderIncident({
        id: receipt.id,
        revision: n,
        recovered: false,
        unclassified: n,
        counts: { waiting: 0, unknown: n, accepted: 0, expired: 0 },
      })
  const call = calls.find((c) => c.text === expected && c.method === (n === 2 ? 'editMessageText' : 'sendMessage'))
  if (!call) return
  return { ...receipt, ...call, receiptTime: receipt.ts }
}
function watchdog(revision: 1 | 2) {
  const receipt = receipts().find((r) => r.id.startsWith('ms-') && r.revision === revision)
  if (!receipt) return
  const expected =
    revision === 1
      ? 'Журнал iapeer-monitor не обновляется более 10 минут или недоступен'
      : 'Журнал iapeer-monitor снова обновляется'
  const call = calls.find(
    (c) => c.text === expected && c.method === (revision === 1 ? 'sendMessage' : 'editMessageText'),
  )
  if (call) return { ...receipt, ...call, receiptTime: receipt.ts }
}
const result = () => ({ pids, polls, calls, receipts: receipts(), fleet: trace() })
for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.once(sig, () => {
    proc?.kill('SIGKILL')
    process.exit(1)
  })
try {
  await boot()
  mark('ready', { ok: true, pid: pids[0], base, bot: bot.url.origin })
  await until('nu rev1', () => !!observation(1))
  await stop()
  await boot()
  assert.equal(calls.filter((c) => c.text === observation(1)?.text).length, 1)
  mark('1', { ...observation(1), pids })
  await Promise.all(
    ([2, 'gap'] as const).map(async (n) => {
      await until(String(n), () => !!observation(n))
      mark(String(n), observation(n)!)
    }),
  )
  if (monitor) {
    await until('monitor-silent rev1', () => !!watchdog(1))
    mark('silent', watchdog(1)!)
    await until('monitor-silent rev2', () => !!watchdog(2))
    const silent = watchdog(1)!,
      restored = watchdog(2)!
    assert.equal(silent.id, restored.id)
    assert.equal(silent.message_id, restored.message_id)
    assert.notEqual(silent.message_id, observation(1)!.message_id)
    assert.notEqual(silent.message_id, observation('gap')!.message_id)
    mark('restored', restored)
  }
  await until('done', () => existsSync(join(dir, 'done')))
  assert(existsSync(join(dir, 'restarted')))
  const first = observation(1)!,
    second = observation(2)!,
    gap = observation('gap')!
  assert.equal(first.id, second.id)
  assert.equal(first.message_id, second.message_id)
  assert.notEqual(first.message_id, gap.message_id)
  assert.equal(calls.length, monitor ? 5 : 3)
  assert.equal(receipts().length, monitor ? 5 : 3)
  const connected = trace().filter((r) => r.pid === pids[1] && r.path === '/fleet/v1/events' && r.status === 200)
  assert(connected.length >= 2, 'did not reconnect to Fleet after restart')
  assert(
    trace().some(
      (r) => r.pid === pids[1] && r.path === '/fleet/v1/notices' && r.status === 200 && r.ts >= connected.at(-1).ts,
    ),
  )
  mark('result', { ok: true, duplicates: 0, ...result() })
} catch (e) {
  mark('result', { ok: false, error: String(e), ...result() })
  throw e
} finally {
  await stop()
  bot.stop(true)
}
