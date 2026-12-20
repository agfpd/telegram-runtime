import { expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

test('real CLI keeps polling while the avatar download is waiting for polls', async () => {
  const root = mkdtempSync(join(tmpdir(), 'avatar-cli-'))
  function put(file: string, data: string) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), data)
  }
  put('.iapeer/peer-profile.json', JSON.stringify({ personality: 'owner', default_runtime: 'telegram',
    intelligence: 'natural', interfaces: { telegram: { user_id: '42' } } }))
  put('peers-profiles.json', JSON.stringify({ version: 2, peers: [{ personality: 'agent',
    runtime: 'codex', interfaces: { telegram: { bot_username: '@Proof_Bot' } } }] }))
  put('runtimes/telegram/bots/proof_bot/.env', 'TELEGRAM_BOT_TOKEN=7:fake\n')
  put('fake.ts', `
    let polls = 0
    globalThis.fetch = async url => {
      const ok = result => Response.json({ok:true,result})
      switch (String(url).split('/').pop()) {
        case 'getMe': return ok({id:7,is_bot:true,username:'Proof_Bot',first_name:'Test'})
        case 'getUpdates': await Bun.sleep(20); polls++; return ok([])
        case 'getUserProfilePhotos': return ok({total_count:1,photos:[[{width:160,height:160,file_id:'a'}]]})
        case 'getFile': return ok({file_path:'photos/test.jpg'})
        case 'test.jpg':
          const start = polls
          while (polls < start + 3) await Bun.sleep(10)
          return new Response(new Uint8Array([255,216,255,1,255,217]))
        default: return ok(true)
      }
    }
  `)
  const child = Bun.spawn([process.execPath, '--preload', join(root, 'fake.ts'),
    join(import.meta.dir, '../src/cli.ts'), 'run'], {
    cwd: root, stdin: 'pipe', stdout: 'ignore', stderr: Bun.file(join(root, 'log')),
    env: { HOME: root, IAPEER_ROOT: root, PATH: '/usr/bin:/bin', TELEGRAM_RUNTIME_IAP_BIN: '/usr/bin/false',
      TELEGRAM_RUNTIME_IAPEER_BIN: '/usr/bin/false', TELEGRAM_APPROVAL: '0', TELEGRAM_NOTICES: '0' },
  })
  try {
    const file = join(root, 'state/telegram-runtime/avatars/proof_bot.jpg')
    for (let i = 0; i < 150 && !(existsSync(file)) && child.exitCode === null; i++) await Bun.sleep(20)
    expect(existsSync(file), readFileSync(join(root, 'log'), 'utf8').slice(-2000)).toBe(true)
    expect(Bun.file(file).size).toBe(6)
  } finally {
    child.kill('SIGKILL')
    await child.exited
    rmSync(root, { recursive: true, force: true })
  }
})
