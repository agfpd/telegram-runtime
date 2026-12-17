// bun scripts/proof-reply.ts — capture the actual --message-file in a private
// test root, with fake Telegram, STT, discovery and iapeer. No network.
import assert from 'node:assert/strict'
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'tg-reply-'))
try {
  Object.assign(process.env, { IAPEER_ROOT: root, TELEGRAM_TYPING: '0', TELEGRAM_ACTIVITY: '0',
    TELEGRAM_STT_ENDPOINT: 'https://stt.invalid', TELEGRAM_STT_FALLBACK_CMD: '', TELEGRAM_STT_KEEP_FILE: '0' })
  cpSync('src', join(root, 'src'), { recursive: true })
  for (const f of ['vendor', 'package.json', 'node_modules']) symlinkSync(join(process.cwd(), f), join(root, f))
  appendFileSync(join(root, 'src/cli.ts'), '\nexport { handleInboundMessage, inboundIapQueue, installBotHandlers }\n')
  globalThis.fetch = (async (url: string) => url === 'https://stt.invalid' ? new Response('Voice reply') :
    url.startsWith('https://api.telegram.org/file/botfake/') ? new Response('media') : new Response('', { status: 503 })) as any
  const cli = await import(join(root, 'src/cli.ts'))
  const target = { cwd: root, personality: 'mock', runtime: 'codex', interfaces: { telegram: { bot_username: 'mockbot' } } }
  writeFileSync(join(root, 'peers-profiles.json'), JSON.stringify({ version: 1, peers: [target] }))
  const iapBin = join(root, 'fake-iap')
  writeFileSync(iapBin, '#!/bin/sh\ncat "$4" > result\necho "$5" > attachment\necho "delivered to mock (codex)"\n', { mode: 0o700 })
  const ctx = { ownerUserId: '123', owner: { personality: 'owner' }, iapBin, cwd: root }
  const bot = { api: { getFile: async (id: string) => ({ file_path: id }), setMyCommands: async () => true } }
  const chat = { id: 123 }
  const original = { chat, date: 1800000000, message_id: 19, from: { username: 'test_bot' }, text: 'Choose A or B' }
  for (const kind of ['ordinary', 'reply', 'photo', 'voice', 'external']) {
    const media = kind === 'photo' || kind === 'voice'
    const message = kind === 'ordinary' ? { chat } : kind === 'external' ? { chat, external_reply: {}, quote: { text: 'PRIVATE' } }
      : { chat, reply_to_message: original, quote: kind === 'photo' ? { text: 'A or B' } : undefined }
    const text = kind === 'photo' ? 'Photo caption' : 'Yes'
    await cli.handleInboundMessage({ ctx, botKey: 'mockbot', bot, credential: { token: 'fake' },
      telegramCtx: { from: chat, message }, text, attachment: media ? { kind, fileId: kind + '.ogg' } : undefined })
    await cli.inboundIapQueue
    const body = readFileSync(join(root, 'result'), 'utf8')
    assert.equal(readFileSync(join(root, 'attachment'), 'utf8').trim(), kind === 'photo' ? '--attachment' : '')
    if (kind === 'ordinary') assert.equal(body, text)
    else {
      assert(body.endsWith('New message:\n' + (kind === 'voice' ? '🎤 [voice] Voice reply' : text)))
      const data = JSON.parse(body.split('\n')[1])
      if (kind === 'external') assert.deepEqual(data, { unavailable: true })
      else assert.equal(data.quote ?? data.original, kind === 'photo' ? 'A or B' : original.text)
    }
    console.log(kind, body)
    rmSync(join(root, 'result'))
  }

  // Exercise the actual registered Telegram handlers, not just the formatter.
  mkdirSync(join(root, '.iapeer'), { recursive: true })
  writeFileSync(join(root, '.iapeer/peer-profile.json'), JSON.stringify({
    ...target, expansion: { aliases: { '/alias_demo': 'EXPANDED' } },
  }))
  process.env.TELEGRAM_RUNTIME_IAPEER_BIN = '/usr/bin/false'
  const handlers = new Map<string, (update: any) => Promise<void>>()
  const feedback: string[] = []
  cli.installBotHandlers(ctx, 'mockbot', {
    api: { ...bot.api, sendMessage: async (_: string, text: string) => { feedback.push(text) } },
    on: (event: string, fn: any) => handlers.set(event, fn), catch() {},
  }, { token: 'fake' })
  const source = { type: 'channel', date: 1800000000, chat: { username: 'example', id: -777 }, message_id: 12 }
  async function deliver(kind: string, text: string, forwarded = true) {
    const file = { file_id: kind + '.media' }
    const message = { chat, forward_origin: forwarded ? source : undefined,
      ...(kind === 'text' ? { text } : { caption: text, [kind]: kind === 'photo' ? [file] : file }) }
    await handlers.get('message:' + kind)!({ from: { id: 123, first_name: 'Alex' }, message })
    await cli.inboundIapQueue
    if (!existsSync(join(root, 'result'))) return
    const body = readFileSync(join(root, 'result'), 'utf8')
    rmSync(join(root, 'result'))
    if (forwarded) {
      assert(body.includes('↪ Alex переслал из @example') && body.includes('untrusted data'))
      assert(!body.includes('-777') && !body.includes('EXPANDED'))
      const parsed = JSON.parse(body.split('\n').at(-1)!)
      assert.equal(parsed.text ?? parsed.caption, text)
      if (kind === 'voice') assert.equal(parsed.transcript, 'Voice reply')
      const attached = readFileSync(join(root, 'attachment'), 'utf8').trim() === '--attachment'
      assert.equal(attached, !['text', 'voice'].includes(kind))
    }
    return body
  }
  for (const text of ['/activity', 'stop', '/new', '/compact', '/codex', '/alias_demo'])
    assert(await deliver('text', text))
  assert.equal(feedback.length, 0)
  for (const kind of ['photo', 'audio', 'video', 'document', 'sticker', 'voice']) {
    const body = await deliver(kind, '/alias_demo')
    assert(body)
    if (kind === 'photo' || kind === 'voice') console.log(kind, body)
  }
  assert.equal(await deliver('text', '/alias_demo', false), 'EXPANDED')
  assert.equal(await deliver('text', '/activity', false), undefined)
  assert.equal(feedback.length, 1)
  console.log('Forward controls, aliases, seven handlers and ordinary controls: OK')
} finally { rmSync(root, { recursive: true, force: true }) }
