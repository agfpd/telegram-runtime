// bun scripts/proof-one-answer.ts /path/to/v0.31.13 — real watchers and
// outbound formatter, isolated transcripts, fake Bot API, no network.
import assert from 'node:assert/strict'
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

if (!process.argv[3]) {
  for (const mode of process.env.SHORT_REPLAY ? ['before', 'after'] : ['before', 'after', 'native', 'immediate', 'multiple', 'off', 'files', 'long', 'none', 'failed', 'late', 'restart', 'adjacent', 'stalled', 'statusFailure', 'foreign']) {
    const root = mkdtempSync(join(tmpdir(), 'tg-status-'))
    try {
      const src = mode === 'before' ? resolve(process.argv[2]) : process.cwd()
      cpSync(join(src, 'src'), join(root, 'src'), { recursive: true })
      for (const f of ['vendor', 'package.json', 'node_modules']) symlinkSync(join(src, f), join(root, f))
      appendFileSync(join(root, 'src/cli.ts'), '\nexport { watchPeerTurn, sendOutboundToTelegram, activityJournal }\n')
      const child = Bun.spawnSync([process.execPath, import.meta.path, root, mode], {
        env: { HOME: root, IAPEER_ROOT: root, TELEGRAM_TYPING: '0', TELEGRAM_ACTIVITY_POLL_MS: '10',
          TELEGRAM_ACTIVITY_EDIT_MS: '5', TELEGRAM_TYPING_MIN_MS: '440', TELEGRAM_TYPING_POLL_MS: '50',
          TELEGRAM_TEMPORARY_PEER: process.env.TELEGRAM_TEMPORARY_PEER ?? 'other',
          REPLAY_PEER: process.env.REPLAY_PEER ?? 'mock', TELEGRAM_DRAFT_FOOTER: mode === 'off' ? '0' : '1' },
        stdout: 'inherit', stderr: 'pipe',
      })
      if (child.exitCode !== 0) throw Error(child.stderr.toString())
    } finally { rmSync(root, { recursive: true, force: true }) }
  }
} else {
  const [, , root, mode] = process.argv
  assert.equal(root, homedir())
  const { watchPeerTurn, sendOutboundToTelegram, activityJournal } = await import(join(root, 'src/cli.ts'))
  const thread = '01a275f8-6baf-72e2-a164-a9b2e98b08ff'
  const dir = join(root, '.codex/sessions')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, 'rollout-x-' + thread + '.jsonl')
  const personality = process.env.REPLAY_PEER!
  const target = { cwd: root, personality, runtime: 'codex', interfaces: { telegram: { bot_username: 'mockbot' } } }
  writeFileSync(join(root, 'peers-profiles.json'), JSON.stringify({ version: 1, peers: [target] }))
  const append = (type: string, payload: any) => appendFileSync(path,
    JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\n')
  append('session_meta', { cwd: root, id: thread, source: 'cli', model_provider: 'openai' })
  const action = (name: string) => append('response_item', { type: 'function_call', name, call_id: name })
  const reset = (Math.floor(Date.now() / 86400000) + 2) * 86400 + 6 * 3600 + 600
  const day = new Date(reset * 1000).toISOString()
  const weekly = ' · 7d 30% ↻ ' + day.slice(8, 10) + '.' + day.slice(5, 7) + ' 09:10'
  const tokens = (input_tokens: number) => append('event_msg', { type: 'token_count',
    rate_limits: { limit_id: 'codex', primary: { window_minutes: 10080, used_percent: 70,
      resets_at: reset }, secondary: null },
    info: { last_token_usage: { input_tokens }, total_token_usage: { input_tokens: 999999 } } })
  const history = new Map<number, string>()
  const statuses = new Set<number>()
  const edits: string[] = []
  const violations: string[] = []
  const deletes: number[] = []
  const replies: string[] = []
  let seq = 0, drafts = 0, files = 0, failed = false
  let release!: () => void
  const gate = new Promise<void>(r => { release = r })
  const bot = { token: 'fake', api: {
    async sendMessageDraft() { drafts++ },
    async sendMessage(chat: string, text: string, opts: any) {
      const status = !opts?.entities
      if (status && mode === 'statusFailure') throw Error('status unavailable')
      if (!status && mode === 'failed' && !failed) {
        failed = true
        return { text: 'mismatch', message_id: ++seq }
      }
      const id = ++seq
      history.set(id, text)
      if (status) {
        statuses.add(id)
        if (opts?.disable_notification !== (mode === 'before' ? undefined : true)) violations.push('status flags')
        if (mode === 'late') await gate
      } else {
        assert(!opts.disable_notification)
        if (text.startsWith('Answer')) assert.equal(opts.entities[0].length, 6)
        replies.push(text)
        if (mode === 'adjacent' && replies.length === 1) await gate
      }
      return { text, message_id: id, entities: opts?.entities }
    },
    async editMessageText(chat: string, id: number, text: string) {
      edits.push(text)
      if (mode === 'late' && id === 2 && text === 'Answer' + footer && history.get(id) === replies[0])
        replies[0] = text
      else if (!statuses.has(id)) violations.push('foreign edit')
      history.set(id, text)
    },
    async deleteMessage(chat: string, id: number) {
      if (!statuses.has(id) || chat !== '123') violations.push('foreign delete')
      deletes.push(id)
      if (mode === 'stalled') await gate
      if (mode === 'restart' && deletes.length === 1) throw Error('network')
      history.delete(id)
      return true
    },
  } }
  globalThis.fetch = (async (url: string, opts: any) => {
    assert(url.endsWith('/botfake/sendDocument'))
    assert(opts.body.get('document') && opts.body.get('chat_id') === '123')
    assert.equal(opts.body.get('caption'), footer.trim())
    files++
    return Response.json({ ok: true, result: { message_id: ++seq } })
  }) as any
  const ctx = { owner: { personality: 'owner', intelligence: 'natural', runtimes: ['telegram'],
    interfaces: { telegram: { user_id: '123' } } }, ownerUserId: '123', bots: new Map([['mockbot', bot]]), credentials: new Map([['mockbot', { token: 'fake' }]]) }
  const answer = (message: string, attachments: string[] = []) =>
    sendOutboundToTelegram(ctx, { message, attachments, fromPersonality: personality, fromRuntime: 'codex' })
  const start = () => watchPeerTurn(bot, '123', target, (peer: string) => peer === 'owner', undefined, { owner: 'owner', text: 'Hello' })
  if (mode === 'immediate') tokens(999) // previous work, before the watcher
  const job = start()
  append('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text',
    text: '<iap from="owner" runtime="telegram"><msg>Hello\n[iapeer taskId=01234567-0123-4567-89ab-0123456789ab]</msg></iap>' }] })
  if (mode === 'native') {
    append('response_item', { type: 'custom_tool_call', name: 'exec', call_id: 'one', input: 'PRIVATE' })
    const completed = (item: object) => append('event_msg', { type: 'item_completed', thread_id: thread, turn_id: 't', item })
    completed({ type: 'CommandExecution', id: 'exec-a', status: 'completed', exit_code: 0,
      command: ['/bin/zsh', '-lc', 'git status -- PRIVATE'] })
    for (const personality of ['linus', 'owner']) completed({ type: 'McpToolCall', id: 'exec-' + personality,
      server: 'iapeer', tool: 'send_to_peer', arguments: { personality, message: 'PRIVATE' }, status: 'completed',
      result: { structuredContent: { ok: true, delivered_to: { personality, runtime: 'codex' } } } })
    append('response_item', { type: 'custom_tool_call_output', call_id: 'one', output: 'PRIVATE' })
  } else action('FIRST')
  if (mode !== 'immediate') tokens(47967)
  await Bun.sleep(90)
  const footer = '\n────────\nCodex\n48k' + weekly
  if (mode === 'native') {
    assert(edits.some(t => t.includes('▸ Ran git status') && t.includes('▸ iapeer.send_to_peer · linus')))
    assert(!edits.some(t => /owner|PRIVATE|JavaScript|▸ exec/.test(t)))
  } else if (!['late', 'statusFailure'].includes(mode)) assert(edits.some(t => t.includes('FIRST')))
  if (mode === 'failed') {
    await assert.rejects(answer('Bad'))
    assert(!deletes.length)
  }
  if (mode === 'foreign') {
    const stale = { message: 'Old', fromPersonality: personality, fromRuntime: 'codex', attachments: [] }
    await sendOutboundToTelegram(ctx, stale, 0)
    await sendOutboundToTelegram(ctx, { ...stale, sentAt: '2000-01-01T00:00:00Z' })
    ctx.ownerUserId = '124'
    await answer('Foreign')
    assert.deepEqual(replies, ['Old\n────────\nCodex', 'Old\n────────\nCodex', 'Foreign'])
    assert(!deletes.length)
    ctx.ownerUserId = '123'
  }
  if (mode === 'files') {
    await answer('', [path])
    assert.deepEqual(deletes, [1])
    await answer('Text', [path])
    assert.equal(files, 2)
    assert.deepEqual(replies, ['Text' + footer])
  } else if (mode === 'long') {
    await answer('x'.repeat(4200))
    await answer('y'.repeat(4096))
    const base = footer.slice(0, -weekly.length)
    const tight = 'z'.repeat(4096 - base.length)
    await answer(tight)
    for (const [index, text] of ['x'.repeat(4200), 'y'.repeat(4096), tight].entries()) {
      const parts = replies.slice(index * 2, index * 2 + 2)
      assert(parts.every(t => t.length <= 4096 && t.endsWith(footer)))
      assert.equal(parts.map(t => t.slice(0, -footer.length)).join(''), text)
    }
  } else if (mode === 'adjacent') {
    const old = answer('First')
    await Bun.sleep(10)
    const next = start()
    append('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text',
      text: '<iap from="owner" runtime="telegram"><msg>Hello</msg></iap>' }] })
    action('NEW')
    tokens(123)
    release()
    await old
    await Bun.sleep(80)
    assert.deepEqual(deletes, [1])
    assert(history.get(3)?.includes('NEW') && !history.get(3)?.includes('FIRST'))
    await answer('Second')
    assert.deepEqual(replies, ['First' + footer, 'Second\n────────\nCodex\n0k' + weekly])
    await next
  } else if (mode !== 'none') {
    await answer('**Answer**')
    if (mode === 'late') release()
    await Bun.sleep(45)
    if (mode === 'immediate') append('event_msg', { type: 'task_complete' })
    action('SECOND')
    tokens(50001)
    await Bun.sleep(80)
    if (mode === 'multiple' || mode === 'off') {
      await answer('Next')
      assert.deepEqual(replies, mode === 'off' ? ['Answer', 'Next'] :
        ['Answer' + footer, 'Next\n────────\nCodex\n50k' + weekly])
    }
    if (mode === 'stalled') release()
  }
  await job
  await Bun.sleep(30)
  if (mode === 'restart') {
    assert.deepEqual(deletes, [1])
    await activityJournal(bot, '124').recover()
    await activityJournal({ ...bot, token: 'other' }, '123').recover()
    assert.deepEqual(deletes, [1])
    // Fresh process, same synthetic state, no in-memory watcher or bot.
    const recovery = Bun.spawnSync([process.execPath, '-e', `
      import { activityJournal } from './src/cli.ts'
      const bot = { token: 'fake', api: {
        async deleteMessage(chat, id) { console.log(JSON.stringify([chat, id])) }
      } }
      await activityJournal(bot, '123').recover()
      await activityJournal(bot, '123').recover()
    `], { cwd: root, env: { HOME: root, IAPEER_ROOT: root } })
    assert.equal(recovery.exitCode, 0, recovery.stderr.toString())
    const [chat, id] = JSON.parse(recovery.stdout.toString())
    assert.deepEqual([chat, id], ['123', 1])
    deletes.push(id)
    history.delete(id)
  }
  assert.deepEqual(violations, [])
  assert.equal(drafts, 0)
  if (mode === 'before') {
    assert.deepEqual([...history.values()], ['Codex · <1s · 47,967 tokens', 'Answer', 'Codex · <1s · 50,001 tokens'])
  } else {
    assert.deepEqual([...history.values()], replies)
    if (mode === 'immediate') assert.deepEqual(replies, ['Answer\n────────\nCodex'])
    if (mode === 'after') assert.deepEqual(replies, ['Answer' + footer])
    assert.deepEqual([...new Set(deletes)], [...statuses])
    assert.equal(statuses.size, mode === 'adjacent' ? 2 : mode === 'statusFailure' ? 0 : 1)
    assert(!edits.some(t => t.includes('SECOND')))
  }
  console.log(personality, mode, { drafts, history: [...history.values()].map(t => t.length > 160 ? t.length : t), deletes, files })
}
