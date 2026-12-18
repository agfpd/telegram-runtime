import { strict as assert } from 'node:assert'
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

// bun scripts/proof-resume.ts /path/to/v0.31.4
// No live sessions or credentials. Export the actual watcher on disposable copies only.
if (!['before', 'after'].includes(process.argv[3])) {
  // Optional offline count on the original trace. Never emit raw events.
  if (process.argv[3]) {
    const path = process.argv[3]
    const release = await import(resolve(process.argv[2], 'src/cli.ts'))
    const { ActivityWindow } = await import('../src/activityWindow.ts')
    const { codexActivityParser } = await import('../src/cli.ts')
    const window = new ActivityWindow(Date.parse('2026-12-15T06:10:12.921Z'))
    const old = release.codexActivityParser(path)
    const parse = codexActivityParser(path)
    let historical = 0, leaked = 0, early = 0
    for (const line of (await Bun.file(path).text()).split('\n')) {
      if (!/"type":"(?:custom_tool_call|function_call|tool_search_call|local_shell_call|image_generation_call|turn_context|task_started|CommandExecution|McpToolCall|FileChange)"/.test(line.slice(0, 320))) continue
      const row = JSON.parse(line)
      if (row.ordinal > 5568) break
      if (row.ordinal <= 5558) historical += old(row).length
      if (!window.current('codex', path, row)) continue
      const actions = parse(row)
      if (!actions.length || !window.first('codex', path, row)) continue
      if (row.ordinal <= 5558) leaked += actions.length
      else early += actions.length
    }
    console.log({ historical, leaked, early })
    assert(historical > 0 && !leaked && early === 2)
  }
  for (const variant of ['before', 'after']) {
    const root = mkdtempSync(join(tmpdir(), 'tg-wake-'))
    try {
      const src = variant === 'before' ? resolve(process.argv[2]) : process.cwd()
      cpSync(join(src, 'src'), join(root, 'src'), { recursive: true })
      for (const file of ['vendor', 'package.json', 'node_modules']) symlinkSync(join(src, file), join(root, file))
      appendFileSync(join(root, 'src/cli.ts'), '\nexport { watchPeerTurn }\n')
      const child = Bun.spawnSync([process.execPath, import.meta.path, root, variant], {
        env: { HOME: root, IAPEER_ROOT: join(root, '.iapeer'), TELEGRAM_TYPING: '0',
          TELEGRAM_ACTIVITY_POLL_MS: '15', TELEGRAM_ACTIVITY_EDIT_MS: '5',
          TELEGRAM_TYPING_MIN_MS: '350', TELEGRAM_TYPING_POLL_MS: '80' },
        stdout: 'inherit', stderr: 'pipe',
      })
      if (child.exitCode !== 0) throw Error(child.stderr.toString())
      const log = child.stderr.toString()
      assert(log.includes('"evt":"reader.none"'))
      assert(log.includes('"evt":"reader.rebind"'))
      if (variant === 'before') assert(log.includes('"steps":639'))
      else assert(!log.includes('"steps":639'))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
} else {
  const [, , root, variant] = process.argv
  assert.equal(root, homedir())
  const { watchPeerTurn, claudeProjectDirName } = await import(join(root, 'src/cli.ts'))
  const thread = '01a275f8-6baf-72e2-a164-a9b2e98b08ff'
  const past = Date.now() - 9 * 3600_000
  for (const mode of ['resume', 'fresh', 'warm', 'switch', 'restore', 'replace', 'claude', 'opencode', 'flip', 'slow']) {
    if (variant === 'before' && mode !== 'resume') continue
    const rt = mode === 'claude' || mode === 'opencode' ? mode : 'codex'
    const cwd = join(root, mode)
    const path = rt === 'codex' ? join(root, '.codex/sessions', mode, 'rollout-x-' + thread + '.jsonl')
      : rt === 'claude' ? join(root, '.claude/projects', claudeProjectDirName(cwd), 'new.jsonl')
      : join(root, '.iapeer/state/opencode', mode, 'events.jsonl')
    mkdirSync(dirname(path), { recursive: true })
    const write = (obj: any, at = Date.now()) => JSON.stringify({ timestamp: new Date(at).toISOString(), ...obj }) + '\n'
    const header = (at: number) => write({ type: 'session_meta', payload: { cwd, id: thread } }, at)
    const turn = () => write({ type: 'event_msg', payload: { type: 'task_started', turn_id: 'current' } })
    let seq = 0
    const action = (name: string, at = Date.now(), origin = at) => {
      if (rt === 'claude') return write({ type: 'assistant', uuid: name,
        message: { content: [{ type: 'tool_use', name }] } }, at)
      if (rt === 'opencode') return JSON.stringify({ schema: 1, time: at, seq: ++seq, type: 'message.part.updated',
        properties: { part: { id: name, type: 'tool', tool: name, state: { status: 'completed', time: { start: origin } } } } }) + '\n'
      return write({ type: 'response_item', payload: { type: 'function_call', name, call_id: name,
        internal_chat_message_metadata_passthrough: { turn_id: origin === past ? 'old' : 'current' } } }, at)
    }
    const receipt = (peer: string, at: number, turn_id: string) => write({ type: 'event_msg', payload: {
      type: 'item_completed', thread_id: thread, turn_id, item: { type: 'McpToolCall', id: peer,
        server: 'iapeer', tool: 'send_to_peer', status: 'completed', arguments: { personality: peer },
        result: { structuredContent: { ok: true, delivered_to: { personality: peer, runtime: 'telegram' } } } },
    } }, at)
    const history = rt === 'codex' ? header(past) + write({ type: 'padding', data: 'x'.repeat(3 * 1024 * 1024) }, past)
      + Array.from({ length: 638 }, (_, i) => action('OLD_' + i, past)).join('') + receipt('old-peer', past, 'old')
      : action('OLD_tool', past)
    if (['resume', 'warm', 'replace', 'flip'].includes(mode)) writeFileSync(path, history)
    if (mode === 'resume') utimesSync(path, past / 1000, past / 1000)
    if (mode === 'switch' || mode === 'claude') {
      const stale = join(dirname(path), rt === 'codex' ? 'rollout-stale.jsonl' : 'old.jsonl')
      writeFileSync(stale, history)
      utimesSync(stale, past / 1000 + 8 * 3600, past / 1000 + 8 * 3600)
    }
    const frames: string[] = []
    const api = {
      async sendMessage(_: any, text: string) { frames.push(text); return { message_id: 1 } },
      async editMessageText(_: any, id: number, text: string) { assert.equal(id, 1); frames.push(text) },
    }
    const job = watchPeerTurn({ api }, 'local', { personality: mode, cwd, runtime: mode === 'flip' ? 'claude' : rt },
      undefined, mode === 'slow' ? Bun.sleep(570).then(() => rt) : Promise.resolve(rt))
    await Bun.sleep(mode === 'slow' ? 450 : 20)
    if (mode === 'replace') renameSync(path, path + '.old')
    if (['restore', 'replace', 'claude', 'opencode'].includes(mode)) writeFileSync(path, history)
    if (mode === 'fresh' || mode === 'switch' || mode === 'slow') writeFileSync(path, header(Date.now()))
    if (rt === 'codex') appendFileSync(path, turn())
    if (mode === 'resume') await Bun.sleep(130) // expose the erroneous intermediate frame before any new gesture
    const early = action('EARLY')
    appendFileSync(path, early)
    await Bun.sleep(45)
    appendFileSync(path, action('OLD_late', past))
    if (rt === 'opencode') appendFileSync(path, action('OLD_bootstrap', Date.now(), past))
    if (rt === 'codex') appendFileSync(path, receipt('old-late', Date.now(), 'old') + receipt('live-peer', Date.now(), 'current'))
    const late = action('LATE')
    appendFileSync(path, late.slice(0, -4))
    await Bun.sleep(30)
    appendFileSync(path, late.slice(-4))
    await job
    const leaks = frames.filter(f => /OLD_|old-peer|old-late/.test(f)).length
    console.log(variant, mode, { frames: frames.length, leaks, early: frames.some(f => f.includes('EARLY')),
      late: frames.some(f => f.includes('LATE')), final: frames.at(-1)?.split('\n')[0] })
    if (variant === 'before') { assert(leaks > 0); continue }
    assert.equal(leaks, 0)
    assert(frames.some(f => f.includes('EARLY') && f.includes('LATE')))
    assert(frames.every(f => (f.match(/EARLY/g)?.length ?? 0) <= 1))
    assert(/^(Codex|Claude Code|OpenCode) · [^\n]+$/.test(frames.at(-1)!))
    if (rt === 'codex') assert(frames.some(f => f.includes('iapeer.send_to_peer → live-peer')))
  }
}
