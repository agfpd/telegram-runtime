// bun scripts/proof-late-footer.ts /path/to/0.31.12
// Real watcher, chunker and queue endpoint; synthetic transcript and Bot API.
import assert from 'node:assert/strict'
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

if (!process.argv[3]) {
  for (const mode of ['before', 'after', 'both', 'tight', 'none', 'during', 'split', 'fallback', 'next', 'failure', 'unmatched', 'foreign', 'long']) {
    const root = mkdtempSync(join(tmpdir(), 'tg-footer-'))
    try {
      const src = mode === 'before' ? resolve(process.argv[2]) : process.cwd()
      cpSync(join(src, 'src'), join(root, 'src'), { recursive: true })
      for (const f of ['vendor', 'package.json', 'node_modules']) symlinkSync(join(src, f), join(root, f))
      appendFileSync(join(root, 'src/cli.ts'), '\nexport { watchPeerTurn, sendOutboundToTelegram }\n')
      const child = Bun.spawnSync([process.execPath, import.meta.path, root, mode], {
        env: { TZ: process.env.TZ ?? 'Pacific/Honolulu', HOME: root, IAPEER_ROOT: root, TELEGRAM_TYPING: '0', TELEGRAM_ACTIVITY_POLL_MS: '10',
          TELEGRAM_TYPING_MIN_MS: '600', TELEGRAM_TYPING_POLL_MS: '50', TELEGRAM_TEMPORARY_PEER: 'mock' },
        stdout: 'inherit', stderr: 'pipe',
      })
      if (child.exitCode !== 0) throw Error(child.stderr.toString())
    } finally { rmSync(root, { recursive: true, force: true }) }
  }
} else {
  const [, , root, mode] = process.argv
  assert.equal(root, homedir())
  const { watchPeerTurn, sendOutboundToTelegram } = await import(join(root, 'src/cli.ts'))
  const dir = join(root, '.codex/sessions')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, 'rollout-mock.jsonl')
  const target = { cwd: root, personality: 'mock', runtime: 'codex', interfaces: { telegram: { bot_username: 'mockbot' } } }
  writeFileSync(join(root, 'peers-profiles.json'), JSON.stringify({ version: 1, peers: [target] }))
  const append = (type: string, payload: any) => appendFileSync(path,
    JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\n')
  append('session_meta', { cwd: root, source: 'cli', model_provider: 'openai' })
  const input = (text: string) => append('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text',
    text: '<iap from="owner" runtime="telegram"><msg>' + text + '\n[iapeer taskId=01234567-0123-4567-89ab-0123456789ab]</msg></iap>' }] })
  const usage = { info: { model_context_window: 258400, last_token_usage: { input_tokens: 153442 } } }
  const reset = (Math.floor(Date.now() / 86400000) + 2) * 86400 + 6 * 3600 + 600
  const day = new Date(reset * 1000).toISOString()
  const weekly = '\n7d 30% ↻ ' + day.slice(8, 10) + '.' + day.slice(5, 7) + ' 09:10'
  const shortReset = Math.floor(Date.now() / 1000) + 3600
  const msk = (seconds: number) => new Date((seconds + 10800) * 1000).toISOString()
  const short = msk(shortReset)
  const prefix = short.slice(0, 10) === msk(Date.now() / 1000).slice(0, 10) ? '' :
    short.slice(8, 10) + '.' + short.slice(5, 7) + ' '
  const limits = mode === 'none' ? {} : { rate_limits: { limit_id: 'codex', primary: { window_minutes: 10080, used_percent: 70,
    resets_at: reset }, secondary: mode === 'both' ? { window_minutes: 300, used_percent: 40, resets_at: shortReset } : null } }
  const replies: { id: number; text: string; entities: any }[] = []
  const edits: typeof replies = []
  let seq = 0
  let release!: () => void
  const gate = new Promise<void>(r => { release = r })
  const bot = { token: 'fake', api: {
    async sendMessage(chat: string, text: string, opts: any) {
      if (mode === 'fallback' && opts?.entities?.length) throw new (await import('grammy')).GrammyError('x', { ok: false, error_code: 400, description: 'invalid entities' }, 'sendMessage', {})
      const id = ++seq
      if (opts?.entities) {
        replies.push({ id, text, entities: opts.entities })
        if (mode === 'during') await gate
      }
      return { text, message_id: id, entities: opts?.entities }
    },
    async editMessageText(chat: string, id: number, text: string, opts: any) {
      if (replies.some(r => r.id === id)) {
        edits.push({ id, text, entities: opts?.entities })
        if (mode === 'failure') throw Error('network')
      }
    },
    async deleteMessage() { return true },
  } }
  const ctx = { owner: { personality: 'owner', intelligence: 'natural', runtimes: ['telegram'],
    interfaces: { telegram: { user_id: '123' } } }, ownerUserId: '123', bots: new Map([['mockbot', bot]]), credentials: new Map([['mockbot', { token: 'fake' }]]) }
  const start = (text: string) => watchPeerTurn(bot, '123', target, undefined, undefined, { owner: 'owner', text })
  const first = start('Hello')
  input(mode === 'unmatched' ? 'Hello!' : 'Hello')
  await Bun.sleep(50)
  const tight = 'x'.repeat(4096 - '\n────────\nCodex\n153k/258k'.length)
  const sending = sendOutboundToTelegram(ctx, { message: mode === 'tight' ? tight : mode === 'long' ? 'x'.repeat(4200) : '**Answer**',
    attachments: [], fromPersonality: 'mock', fromRuntime: 'codex' })
  if (mode !== 'during') await sending
  await Bun.sleep(259)
  assert.equal(replies.length, mode === 'long' ? 2 : 1)
  const last = replies.at(-1)!
  assert(last.text.endsWith(mode === 'before' ? '\n\nCodex · <1s' : '\n────────\nCodex'))
  const next = mode === 'next' ? start('Next') : undefined
  if (next) input('Next')
  if (mode === 'foreign') append('event_msg', { type: 'task_started' })
  if (mode === 'both') append('turn_context', { turn_id: 'a', model: 'sample-6', effort: 'high' })
  if (mode === 'split') {
    append('event_msg', { type: 'token_count', ...limits })
    await Bun.sleep(50)
    append('event_msg', { type: 'token_count', ...usage })
  } else append('event_msg', { type: 'token_count', ...usage, ...limits })
  if (mode === 'after') {
    await Bun.sleep(70)
    append('event_msg', { type: 'token_count', info: { last_token_usage: { input_tokens: 153803 } }, ...limits })
  }
  append('event_msg', { type: 'task_complete' })
  await Bun.sleep(65)
  release()
  await Promise.all([sending, first, next])
  const skip = ['next', 'foreign', 'unmatched'].includes(mode)
  assert.equal(edits.length, skip ? 0 : ['split', 'long'].includes(mode) ? 2 : 1)
  const line = mode === 'before' ? ' · 7d 30%' : ['tight', 'none'].includes(mode) ? '' :
    mode === 'both' ? '\n5h 60% ↻ ' + prefix + short.slice(11, 16) + ' · ' + weekly.slice(1) : weekly
  const extra = mode === 'before' ? ' · 153,442 tokens' + line :
    (mode === 'both' ? ' · sample-6 · high' : '') + '\n153k/258k' + line.replace(/^\n/, ' · ')
  if (!skip) assert.deepEqual(edits.at(-1), { ...last, text: last.text + extra })
  assert(edits.every(e => e.text.length <= 4096))
  assert.equal(replies.length, mode === 'long' ? 2 : 1)
  console.log(mode, 'sent:', replies.length, 'edits:', edits.length, (edits.at(-1) ?? last).text.split('\n────────\n').at(-1))
}
