// bun scripts/proof-collapse.ts /path/to/v0.31.7 — real watchers and
// outbound formatter, isolated transcripts, fake Bot API, no network.
import assert from 'node:assert/strict'
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

if (!process.argv[3]) {
  for (const mode of ['before', 'after', 'pilot', 'failed', 'stalled', 'off']) {
    const root = mkdtempSync(join(tmpdir(), 'tg-status-'))
    try {
      const src = mode === 'before' ? resolve(process.argv[2]) : process.cwd()
      cpSync(join(src, 'src'), join(root, 'src'), { recursive: true })
      for (const f of ['vendor', 'package.json', 'node_modules']) symlinkSync(join(src, f), join(root, f))
      appendFileSync(join(root, 'src/cli.ts'), '\nexport { watchPeerTurn, sendOutboundToTelegram }\n')
      const child = Bun.spawnSync([process.execPath, import.meta.path, root, mode], {
        env: { HOME: root, IAPEER_ROOT: root, TELEGRAM_TYPING: '0', TELEGRAM_ACTIVITY_POLL_MS: '10',
          TELEGRAM_ACTIVITY_EDIT_MS: '5', TELEGRAM_TYPING_MIN_MS: '550', TELEGRAM_TYPING_POLL_MS: '50',
          TELEGRAM_DRAFT_PEER: mode === 'after' ? 'other' : 'mock', TELEGRAM_DRAFT_FOOTER: mode === 'off' ? '0' : '1' },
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
  const drafts: [number, string][] = []
  const messages: string[] = []
  const edits: [number, string][] = []
  const bot = { token: 'fake', api: {
    async sendMessageDraft(chat: number, id: number, text: string) {
      assert(chat === 123 && id > 0)
      drafts.push([id, text])
      if (mode === 'failed') throw Error('unavailable')
      if (mode === 'stalled') await new Promise(() => {})
      return true
    },
    async sendMessage(chat: string, text: string, opts: any) {
      messages.push(text)
      if (text.startsWith('Answer')) assert.equal(opts.entities[0].length, 6)
      return { text, message_id: messages.length, entities: opts?.entities }
    },
    async editMessageText(chat: string, id: number, text: string) { edits.push([id, text]) },
  } }
  const ctx = { ownerUserId: '123', bots: new Map([['mockbot', bot]]), credentials: new Map([['mockbot', {}]]) }
  async function answer(message: string) {
    const envelope = { message, attachments: [], fromPersonality: 'mock', fromRuntime: 'codex' }
    await sendOutboundToTelegram(ctx, envelope)
    assert.equal(envelope.message, message)
  }
  const job = watchPeerTurn(bot, '123', target)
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
  if (!['before', 'after'].includes(mode)) {
    await answer('Next')
    await answer('Adjacent')
  }
  await job
  if (mode === 'before' || mode === 'after') {
    assert(!drafts.length)
    const finals = edits.filter(([, t]) => !t.split('\n')[0].endsWith('…'))
    console.log(mode, finals)
    assert.equal(finals.length, 2)
    if (mode === 'before') assert(finals[0][1].includes('IAP →'))
    else {
      assert.deepEqual(finals, [[1, 'Codex · <1s · 47,967 tokens'], [3, 'Codex · <1s · 50,001 tokens']])
      assert(edits.some(([, t]) => t.includes('iapeer.send_to_peer')))
      assert(!edits.some(([id, t]) => id === 3 && /FIRST|iapeer/.test(t)))
    }
  } else {
    console.log(mode, { drafts: drafts.length, messages })
    assert.equal(edits.length, 0)
    assert.deepEqual(messages, mode === 'off' ? ['Answer', 'Next', 'Adjacent'] :
      ['Answer\n\nCodex · <1s · 47,967 tokens', 'Next\n\nCodex · <1s · 50,001 tokens', 'Adjacent'])
    if (mode === 'failed') assert.equal(drafts.length, 1)
    if (mode === 'pilot') {
      assert(drafts.some(([id, t]) => id === drafts[0][0] && t.includes('FIRST') && t.includes('iapeer.send_to_peer')))
      assert(drafts.some(([id, t]) => id !== drafts[0][0] && t.includes('SECOND') && !/FIRST|iapeer/.test(t)))
    }
  }
}
