// macOS/Bun contrast: bun scripts/proof-assessment-drain.ts /absolute/0.31.1/package/src/cli.ts
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { dirname, isAbsolute, join } from 'node:path'

const probe = (path: string) => new Promise<any>((resolve, reject) => {
  const nonce = randomUUID()
  const s = createConnection(path, () => s.write(JSON.stringify({ v: 1, nonce }) + '\n'))
  let data = ''
  s.setTimeout(1000, () => s.destroy(Error('timeout')))
  s.on('data', chunk => { data += chunk })
  s.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT' || err.code === 'ECONNREFUSED') resolve({ error: err.code })
    else reject(err)
  })
  s.on('close', () => {
    try {
      const row = JSON.parse(data)
      assert.equal(row.nonce, nonce)
      resolve(row)
    } catch (e) { reject(e) }
  })
})

async function run(cli: string, baseline: boolean) {
  const home = mkdtempSync('/tmp/tg-ab-')
  const root = join(home, 'root'), cwd = join(home, 'owner')
  const dir = join(root, 'state/iapeer/assessment-v1'), sock = join(dir, 'telegram.sock')
  const snapshot = () => JSON.parse(readFileSync(join(dir, 'ingress/telegram.json'), 'utf8'))
  const put = (path: string, obj: unknown) => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, typeof obj === 'string' ? obj : JSON.stringify(obj))
  }
  put(join(dir, 'enabled.json'), { v: 1, enabled: true })
  const owner = { personality: 'owner', cwd, runtime: 'telegram', runtimes: ['telegram'],
    intelligence: 'natural', interfaces: { telegram: { user_id: '42' } } }
  const peer = { personality: 'agent', cwd: join(home, 'agent'), runtime: 'codex', runtimes: ['codex'],
    intelligence: 'artificial', interfaces: { telegram: { bot_username: 'proof_bot' } } }
  for (const p of [owner, peer]) put(join(p.cwd, '.iapeer/peer-profile.json'), p)
  put(join(root, 'peers-profiles.json'), { version: 1, peers: [owner, peer] })
  put(join(root, 'runtimes/telegram/bots/proof_bot/.env'), 'TELEGRAM_BOT_TOKEN=7:fixture\n')
  let polls = 0
  const api = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) {
    const method = new URL(req.url).pathname.split('/').pop()
    const ok = (result: unknown) => Response.json({ ok: true, result })
    if (method === 'getMe') return ok({ id: 7, is_bot: true, username: 'proof_bot', first_name: 'Fixture' })
    if (method === 'getUpdates') {
      const n = ++polls
      while (n > allow && !done) await Bun.sleep(10)
      if (n === 2 || n === 9) return Response.json({ ok: false, error_code: 500, description: 'fixture' }, {status:500})
      if (n === 3) return ok(Array.from({length:100}, (_, i) => ({ update_id:i+1 })))
      if (n === 4 || n === 6) return ok([{ update_id:n === 4 ? 101 : 102, message: { date: 1, message_id: n, text: 'fixture',
        chat: { id: 42, type: 'private' }, from: { id: 42, is_bot: false, first_name: 'Fixture' } } }])
      return ok([])
    }
    return ok(true)
  } })
  const preload = join(home, 'local.ts')
  put(preload, `
    const send = globalThis.fetch
    globalThis.fetch = (input, init) => {
      const u = new URL(input instanceof Request ? input.url : input)
      if (u.origin !== 'https://api.telegram.org' || !u.pathname.startsWith('/bot7:fixture/')) throw Error('not local')
      return send('${api.url.origin}' + u.pathname, { ...init, redirect: 'error' })
    }
  `)
  const start = () => Bun.spawn([process.execPath, '--preload', preload, cli, 'run'], {
    cwd, env: { HOME: home, PATH: process.env.PATH, IAPEER_ROOT: root, TELEGRAM_RUNTIME_IAP_BIN: '/usr/bin/true',
      TELEGRAM_APPROVAL: '0', TELEGRAM_NOTICES: '0', TELEGRAM_ACTIVITY: '0' },
    stdin: 'pipe', stdout: 'ignore', stderr: Bun.file(join(home, 'stderr')),
  })
  let allow = 0, done = false
  const child = start()
  const step = async (n: number) => {
    allow = n
    for (let i = 0; i < 300 && child.exitCode === null; i++) {
      if (polls > n) {
        const h = await probe(sock)
        const disk = snapshot()
        assert.equal(h.healthySinceMs, disk.healthySinceMs)
        assert.deepEqual(h.byPeer, disk.byPeer)
        console.log({baseline, n, ready: !!h.healthySinceMs, owner:h.lastUserMs, peer:h.byPeer.agent})
        return h
      }
      await Bun.sleep(50)
    }
    throw Error(readFileSync(join(home, 'stderr'), 'utf8'))
  }
  try {
    assert((await step(1)).healthySinceMs)
    assert(!(await step(2)).healthySinceMs)
    const page = await step(3)
    assert.equal(!!page.healthySinceMs, baseline)
    assert(!page.byPeer.agent)
    await step(4)
    const known = await step(5)
    assert(known.healthySinceMs && known.byPeer.agent === known.lastUserMs)
    put(join(root, 'peers-profiles.json'), {version:1, peers:[owner]})
    const missing = await step(6)
    assert(missing.lastUserMs > known.lastUserMs)
    assert.equal(!!missing.healthySinceMs, baseline)
    assert.equal(!!(await step(7)).healthySinceMs, baseline)
    put(join(root, 'peers-profiles.json'), {version:1, peers:[owner, peer]})
    const restored = await step(8)
    assert(restored.healthySinceMs)
    assert.equal(restored.byPeer.agent, baseline ? known.lastUserMs : missing.lastUserMs)
    assert(!(await step(9)).healthySinceMs)
    const empty = await step(10)
    assert(empty.healthySinceMs)
    assert.deepEqual(empty.byPeer, restored.byPeer)
  } finally {
    done = true
    child.kill('SIGKILL')
    await child.exited
    api.stop(true)
    rmSync(home, { recursive: true, force: true })
  }
}
const previous = process.argv[2]
assert(previous && isAbsolute(previous))
await run(previous, true)
await run(join(import.meta.dir, '../src/cli.ts'), false)
