// macOS/Bun contrast: bun scripts/proof-assessment-restart.ts /absolute/0.31.0/package/src/cli.ts
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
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
      await Bun.sleep(100)
      return ok(++polls === 1 ? [{ update_id: 1, message: { date: 1, message_id: 1, text: 'fixture',
        chat: { id: 42, type: 'private' }, from: { id: 42, is_bot: false, first_name: 'Fixture' } } }] : [])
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
  let child = start()
  const wait = async () => {
    const initial = polls
    for (let i = 0; i < 100 && child.exitCode === null; i++) {
      if (polls >= initial + 3 && snapshot().healthySinceMs) return
      await Bun.sleep(50)
    }
    throw Error(readFileSync(join(home, 'stderr'), 'utf8'))
  }
  try {
    await wait()
    const first = await probe(sock), ino = statSync(sock).ino, pid = child.pid
    assert(first.healthySinceMs && first.lastUserMs && first.byPeer.agent === first.lastUserMs)
    child.kill('SIGKILL')
    await child.exited
    assert.equal(statSync(sock).ino, ino)
    const stale = await probe(sock)
    assert(stale.error)
    child = start()
    await wait()
    if (baseline) await Bun.sleep(15500) // include the old implementation's retry
    const disk = snapshot(), second = await probe(sock)
    assert(disk.healthySinceMs > first.healthySinceMs)
    assert.equal(disk.lastUserMs, first.lastUserMs)
    assert.deepEqual(disk.byPeer, first.byPeer)
    if (baseline) {
      assert.equal(second.error, 'ENOENT')
      assert.equal(statSync(sock).ino, ino)
    } else {
      assert.equal(second.lastUserMs, first.lastUserMs)
      assert.deepEqual(second.byPeer, first.byPeer)
      assert(second.healthySinceMs > first.healthySinceMs)
      assert.equal(statSync(sock).mode & 0o777, 0o600)
    }
    console.log(JSON.stringify({ baseline, pid, restarted: child.pid, polls, ino, stale, first, disk, second }))
  } finally {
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
