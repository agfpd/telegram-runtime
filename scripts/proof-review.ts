// Real bridge worker, warning and watcher; isolated v2 CLI and Bot API doubles.
import assert from 'node:assert/strict'
import { appendFileSync, cpSync, realpathSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

if (!process.argv[2]) {
  for (const activity of ['0', '1']) {
    const root = mkdtempSync(join(tmpdir(), 'tg-review-'))
    try {
      cpSync('src', join(root, 'src'), { recursive: true })
      for (const f of ['vendor', 'package.json', 'node_modules']) symlinkSync(join(process.cwd(), f), join(root, f))
      appendFileSync(join(root, 'src/cli.ts'), '\nexport { openSubmissions }\n')
      const child = Bun.spawnSync([process.execPath, import.meta.path, root], {
        cwd: root, env: { HOME: root, IAPEER_ROOT: root, TELEGRAM_SUBMISSION: '2', TELEGRAM_ACTIVITY: activity,
          TELEGRAM_TYPING_POLL_MS: '40', TELEGRAM_TYPING_MIN_MS: '60', TELEGRAM_IAP_SEND_TIMEOUT_MS: '100',
          TELEGRAM_TYPING_CAP_MS: '1800', TELEGRAM_ACTIVITY_POLL_MS: '15', TELEGRAM_ACTIVITY_EDIT_MS: '5' },
      })
      if (child.exitCode !== 0) throw Error(child.stderr.toString())
      assert(child.stderr.toString().includes('"evt":"runtime-flip"'))
      console.log('review warning + delayed fallback typing, activity=' + activity + ': PASS')
    } finally { rmSync(root, { recursive: true, force: true }) }
  }
} else {
  const root = process.argv[2]
  assert(root === process.env.HOME && root === process.env.IAPEER_ROOT && realpathSync(root) === process.cwd())
  const { openSubmissions } = await import(join(root, 'src/cli.ts'))
  const peer = { personality: 'mock', runtime: 'claude', cwd: root, interfaces: { telegram: { bot_username: 'mockbot' } } }
  writeFileSync('peers-profiles.json', JSON.stringify({ version: 1, peers: [peer] }))
  const iapBin = join(root, 'fake-core')
  writeFileSync(iapBin, `#!/bin/sh
if [ "$2" = --protocol ]; then
  echo '{"version":2,"ready":true,"storeId":"00000000-1111-2222-3333-444444444444","maxAccepted":0}'
  exit
fi
id=$2
if [ "$1" = submit ]; then id=$4; fi
case "$id" in
 v2:1:*) state=review; rt=claude ;;
 v2:2:*) if [ "$1" = submit ]; then state=queued; rt=claude; else state=delivered; rt=codex; fi ;;
 *) exit 1 ;;
esac
printf '{"requestId":"%s","state":"%s","runtime":"%s"}' "$id" "$state" "$rt"
`, { mode: 0o700 })
  const warnings: any[] = [], frames: string[] = []
  let typing = 0
  const bot = { token: 'fake', api: {
    async sendChatAction() { typing++ },
    async sendMessage(chat: string, text: string, opts: any) {
      if (opts.disable_notification) frames.push(text)
      else warnings.push({ chat, text, opts })
      return { message_id: 9 }
    },
    async editMessageText(_: string, __: number, text: string) { frames.push(text) },
    async deleteMessage() { return true },
  } }
  const q = await openSubmissions({ owner: { personality: 'owner' }, cwd: root, ownerUserId: '123',
    bots: new Map([['mockbot', bot]]), iapBin })
  for (const id of [1, 2]) {
    q.save({ bot: 'mockbot', target: 'mock', source: '7:123:' + id, message: 'Hello', updateId: id })
    await q.tick()
  }
  await Bun.sleep(250) // idle beyond both initial typing and legacy send timeout
  const before = typing
  mkdirSync('logs/lifecycle', { recursive: true })
  writeFileSync('logs/lifecycle/codex-mock.log', 'busy')
  mkdirSync('.codex/sessions', { recursive: true })
  const id = '01a275f8-6baf-72e2-a164-a9b2e98b08ff'
  const path = '.codex/sessions/rollout-x-' + id + '.jsonl'
  const append = (type: string, payload: object) => appendFileSync(path,
    JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\n')
  append('session_meta', { cwd: root, id, source: 'cli', model_provider: 'openai' })
  append('event_msg', { type: 'task_started', turn_id: 'new' })
  append('response_item', { type: 'function_call', name: 'FALLBACK_ACTION', call_id: 'example' })
  for (let i = 0; i < 4; i++) await q.tick(Date.now() + 60000)
  await Bun.sleep(300)
  assert.equal(warnings.length, 1)
  assert.equal(warnings[0].chat, '123')
  assert.equal(warnings[0].opts.reply_parameters.message_id, 1)
  assert.match(warnings[0].text, /Доставка не подтверждена.*review: v2:1:/)
  assert(typing > before)
  assert.equal(frames.some(f => f.includes('FALLBACK_ACTION')), process.env.TELEGRAM_ACTIVITY === '1')
  q.close()
}
