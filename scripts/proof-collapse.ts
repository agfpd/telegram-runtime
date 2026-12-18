// bun scripts/proof-collapse.ts /path/to/v0.31.15 — real watchers and
// outbound formatter, isolated transcripts, fake Bot API, no network.
import assert from 'node:assert/strict'
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

if (!process.argv[3]) {
  for (const mode of ['before', 'after']) {
    const root = mkdtempSync(join(tmpdir(), 'tg-status-'))
    try {
      const src = mode === 'before' ? resolve(process.argv[2]) : process.cwd()
      cpSync(join(src, 'src'), join(root, 'src'), { recursive: true })
      for (const f of ['vendor', 'package.json', 'node_modules']) symlinkSync(join(src, f), join(root, f))
      appendFileSync(join(root, 'src/cli.ts'), '\nexport { watchPeerTurn, sendOutboundToTelegram }\n')
      const child = Bun.spawnSync([process.execPath, import.meta.path, root, mode], {
        env: { HOME: root, IAPEER_ROOT: root, TELEGRAM_TYPING: '0', TELEGRAM_ACTIVITY_POLL_MS: '10',
          TELEGRAM_ACTIVITY_EDIT_MS: '5', TELEGRAM_TYPING_MIN_MS: '550', TELEGRAM_TYPING_POLL_MS: '50',
          TELEGRAM_DRAFT_FOOTER: '1' },
        stdout: 'inherit', stderr: 'pipe',
      })
      if (child.exitCode !== 0) throw Error(child.stderr.toString())
    } finally { rmSync(root, { recursive: true, force: true }) }
  }
} else {
  const [, , root, mode] = process.argv
  assert.equal(root, homedir())
  const { watchPeerTurn, sendOutboundToTelegram } = await import(join(root, 'src/cli.ts'))
  const thread = '01a275f8-6baf-72e2-a164-a9b2e98b08ff'
  const dir = join(root, '.codex/sessions')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, 'rollout-x-' + thread + '.jsonl')
  const target = { cwd: root, personality: 'mock', runtime: 'codex', interfaces: { telegram: { bot_username: 'mockbot' } } }
  writeFileSync(join(root, 'peers-profiles.json'), JSON.stringify({ version: 1, peers: [target] }))
  const append = (type: string, payload: any) => appendFileSync(path,
    JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\n')
  append('session_meta', { cwd: root, id: thread })
  const messages: string[] = []
  const edits: [number, string][] = []
  const bot = { token: 'fake', api: {
    async sendMessage(chat: string, text: string, opts: any) {
      messages.push(text)
      if (text.startsWith('Answer')) assert.equal(opts.entities[0].length, 6)
      return { text, message_id: messages.length, entities: opts?.entities }
    },
    async editMessageText(chat: string, id: number, text: string) { edits.push([id, text]) },
  } }
  const ctx = { owner: { personality: 'owner', intelligence: 'natural', runtimes: ['telegram'],
    interfaces: { telegram: { user_id: '-123' } } }, ownerUserId: '-123', bots: new Map([['mockbot', bot]]), credentials: new Map([['mockbot', {}]]) }
  async function answer(message: string) {
    const envelope = { message, attachments: [], fromPersonality: 'mock', fromRuntime: 'codex' }
    await sendOutboundToTelegram(ctx, envelope)
    assert.equal(envelope.message, message)
  }
  const job = watchPeerTurn(bot, '-123', target)
  const action = (name: string) => append('response_item', { type: 'function_call', name, call_id: name })
  const tokens = (input_tokens: number) => append('event_msg', { type: 'token_count',
    info: { last_token_usage: { input_tokens }, total_token_usage: { input_tokens: 999999 } } })
  const receipt = (id: string) => append('event_msg', { type: 'item_completed', thread_id: thread, turn_id: 't',
    item: { type: 'McpToolCall', id, server: 'iapeer', tool: 'send_to_peer', status: 'completed',
      arguments: { personality: 'alice' }, result: { structuredContent: { ok: true,
        delivered_to: { personality: 'alice', runtime: 'telegram' } } } } })
  action('FIRST')
  tokens(123)
  tokens(47967)
  receipt('one')
  await Bun.sleep(90)
  await answer('**Answer**')
  await Bun.sleep(60)
  receipt('late')
  await Bun.sleep(45)
  action('SECOND')
  tokens(50001)
  await Bun.sleep(90)
  await job
  const finals = edits.filter(([, t]) => !t.split('\n')[0].endsWith('…'))
  console.log(mode, finals)
  const prefix = mode === 'before' ? 'Codex · <1s' : 'Codex'
  assert.deepEqual(finals, [[1, prefix + (mode === 'before' ? ' · 47,967 tokens' : ' · 48k')], [3, prefix + (mode === 'before' ? ' · 50,001 tokens' : ' · 50k')]])
  assert(edits.some(([, t]) => t.includes('iapeer.send_to_peer')))
  assert(!edits.some(([id, t]) => id === 3 && /FIRST|iapeer/.test(t)))
  assert.equal(messages[1], mode === 'before' ? 'Answer' : 'Answer\n────────\nCodex')
}
