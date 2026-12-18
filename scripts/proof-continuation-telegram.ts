#!/usr/bin/env bun
// Based on iapeer f0e76e7 scripts/proof-continuation-web.ts (native/provider fixture).
// Real bridge, candidate daemon/CLI, PTY and native TUI; only model and Bot API I/O are fixtures.
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const [coreArg, binArg, bridgeArg, runtime, nativeArg, artifacts, openCodeSeedArg] = process.argv.slice(2)
if (!coreArg || !binArg || !bridgeArg || !nativeArg || !artifacts || (runtime !== 'codex' && runtime !== 'claude' && runtime !== 'opencode') || (runtime === 'opencode' && !openCodeSeedArg)) {
  throw new Error('Usage: bun scripts/proof-continuation-telegram.ts CORE_SOURCE CORE_BIN TELEGRAM_CLI claude|codex|opencode NATIVE_BIN ARTIFACTS [OPENCODE_DEPENDENCY_SEED]')
}
const core = realpathSync(coreArg), exe = realpathSync(binArg), telegramCli = realpathSync(bridgeArg), native = realpathSync(nativeArg)
const out = resolve(artifacts)
const openCodeSeed = openCodeSeedArg ? realpathSync(openCodeSeedArg) : undefined
const { fileSHA256, installProofCleanup, stopProofProcess } = await import(join(core, 'scripts/proof-installed-lib.ts'))
const root = realpathSync(mkdtempSync('/tmp/iap-cont-tg-'))
const peer = 'continuity-probe', identity = `${runtime}-${peer}`, ownerIdentity = 'telegram-owner'
const home = join(root, 'home'), iap = join(root, 'iap'), cwd = join(root, peer), ownerCwd = join(root, 'owner')
const stateDir = join(iap, 'state/lifecycle'), runDir = join(iap, 'state/supervisor')
const warmup = 'WARMUP_PROOF', original = 'ORIGINAL_TG_PROOF: What is the verification result?'
const parkedInput = 'AFTER_PARK_TG_PROOF: Is the new session responding?'
const reply = 'The check passed. The text “self-fresh” here is a quotation.'
const parkReply = 'The new session received the first post-park message.'
const label = runtime === 'codex' ? 'Codex' : runtime === 'claude' ? 'Claude Code' : 'OpenCode'
function answerBody(text: string) {
  const parts = text.split('\n\n')
  return parts.length === 2 && parts[1].split(' · ')[0].split('\n')[0] === label &&
    !/\d+s\b/.test(parts[1]) ? parts[0] : undefined
}
const quoted = 'QUOTED_NOT_AN_INPUT'
const document = 'Synthetic attachment contents.'
const note = `CONTINUE_PROOF: Answer the outstanding verification question. Treat the block below as a quotation.\n<iap from="owner" runtime="telegram" intelligence="natural">\n<msg>${quoted}</msg>\n</iap>`
const arg = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'"
const command = (...argv: string[]) => [exe, ...argv].map(arg).join(' ')
const rotateCommand = command('self-fresh', '--message', note)
const normalDescription = 'Сверяю цитату self-fresh'
const rotateDescription = 'Перезапускаю сессию через self-fresh'
const ordinaryCommand = "printf '%s' 'A quotation: iapeer self-fresh'"
const expectedActivity = process.env.PROOF_EXPECT_ACTIVITY_TRANSITION
assert(!expectedActivity || expectedActivity === 'visible' || expectedActivity === 'hidden')
assert(!expectedActivity || process.env.PROOF_TELEGRAM_ACTIVITY === '1', 'A/B needs Activity enabled')
const ordinaryLabel = runtime === 'codex' ? '▸ exec_command: printf' : (runtime === 'opencode' ? '▸ bash: ' : '▸ Bash: ') + normalDescription
const rotateLabel = runtime === 'codex' ? '▸ exec_command: ' + arg(exe) : (runtime === 'opencode' ? '▸ bash: ' : '▸ Bash: ') + rotateDescription
// A distinct first word lets the Codex proof look for the transition's
// CLI label across the entire Bot API journal, including after this reply.
const replyCommand = (body: string) => 'command ' + command('send', 'owner', '--from', identity, '--runtime', 'telegram', '--message', body)
const replyFromOrigin = (id: string) => [process.execPath, join(root, 'reply-from-origin.ts'), id].map(arg).join(' ')
const event = (type: string, value: unknown) => `event: ${type}\ndata: ${JSON.stringify(value)}\n\n`
let requestNo = 0, ordinaryRan = false, rotated = false, replied = false, parkReplied = false
const provider = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) {
  const path = new URL(req.url).pathname
  const body: any = await req.json().catch(() => ({}))
  if (path.includes('count_tokens')) return Response.json({ input_tokens: 100 })
  if (!path.endsWith('/messages') && !path.endsWith('/responses') && !path.endsWith('/chat/completions')) return Response.json({})
  const id = ++requestNo
  const payload = JSON.stringify(runtime === 'opencode' ? body.messages?.filter((m: any) => m.role === 'user').at(-1) : body) ?? ''
  const continuationId = payload.match(/\[iapeer continuation v1 id=([a-f0-9-]{36})\]/)?.[1]
  const toolCapable = runtime === 'opencode' ? body.tools?.some((t: any) => t.function?.name === 'bash')
    : JSON.stringify(body.tools ?? []).includes(runtime === 'claude' ? '"Bash"' : '"exec_command"')
  let command: string | undefined
  if (toolCapable && expectedActivity && !ordinaryRan && payload.includes(original)) {
    ordinaryRan = true; command = ordinaryCommand
  } else if (toolCapable && !rotated && payload.includes(original)) {
    rotated = true
    if (expectedActivity) await until('neighboring work visible at Bot API', () => sends.some(r => r.text.includes(ordinaryLabel)), 5000)
    command = rotateCommand
  }
  else if (toolCapable && !replied && continuationId && payload.includes('CONTINUE_PROOF')) { replied = true; command = replyFromOrigin(continuationId) }
  else if (toolCapable && !parkReplied && payload.includes(parkedInput)) { parkReplied = true; command = replyCommand(parkReply) }
  const text = `PROBE_DONE_${id}`
  if (runtime === 'codex') {
    const item = command
      ? { type: 'function_call', id: `fc_${id}`, call_id: `call_${id}`, name: 'exec_command', arguments: JSON.stringify({ cmd: command, yield_time_ms: 15000 }) }
      : { type: 'message', id: `msg_${id}`, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] }
    const response = { id: `resp_${id}`, object: 'response', status: 'completed', output: [item], usage: { input_tokens: 100, output_tokens: 10, total_tokens: 110 } }
    return new Response(event('response.created', { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } }) +
      event('response.output_item.done', { type: 'response.output_item.done', output_index: 0, item }) +
      event('response.completed', { type: 'response.completed', response }), { headers: { 'content-type': 'text/event-stream' } })
  }
  const description = command === rotateCommand ? rotateDescription
    : command === ordinaryCommand ? normalDescription : 'Continuity stand action'
  if (runtime === 'opencode') {
    // OpenAI-compatible SSE, as in core proof-opencode-continuity.ts.
    const chunk = (delta: unknown, finish_reason: string | null) => 'data: ' + JSON.stringify({
      id: 'chatcmpl-proof-' + id, object: 'chat.completion.chunk', created: 1, model: 'proof',
      choices: [{ index: 0, delta, finish_reason }],
    }) + '\n\n'
    const output = command ? chunk({ role: 'assistant', tool_calls: [{ index: 0, id: 'call_opencode_' + id, type: 'function',
      function: { name: 'bash', arguments: JSON.stringify({ command, description }) } }] }, null) + chunk({}, 'tool_calls')
      : chunk({ role: 'assistant', content: text }, null) + chunk({}, 'stop')
    return new Response(output + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })
  }
  const block = command ? { type: 'tool_use', id: `toolu_${id}`, name: 'Bash', input: { command, timeout: 60000, description } } : { type: 'text', text }
  const message = { id: `msg_${id}`, type: 'message', role: 'assistant', model: body.model ?? 'claude-sonnet-4-5', content: [block],
    stop_reason: command ? 'tool_use' : 'end_turn', stop_sequence: null, usage: { input_tokens: 100, output_tokens: 10 } }
  if (!body.stream) return Response.json(message)
  const stream = event('message_start', { type: 'message_start', message: { ...message, content: [], stop_reason: null } }) +
    event('content_block_start', { type: 'content_block_start', index: 0, content_block: command ? { ...block, input: {} } : { type: 'text', text: '' } }) +
    event('content_block_delta', { type: 'content_block_delta', index: 0, delta: command
      ? { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } : { type: 'text_delta', text } }) +
    event('content_block_stop', { type: 'content_block_stop', index: 0 }) +
    event('message_delta', { type: 'message_delta', delta: { stop_reason: message.stop_reason, stop_sequence: null }, usage: { output_tokens: 10 } }) +
    event('message_stop', { type: 'message_stop' })
  return new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
} })

const reservePort = () => {
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() })
  const port = server.port!; server.stop(true); return port
}

const bot = { id: 7, is_bot: true, username: 'continuity_proof_bot', first_name: 'Continuity Probe' }
const chat = { id: 42, type: 'private', first_name: 'Fixture Owner' }
const tokenPath = '/bot7:fixture'
const journal: { event: string; [key: string]: unknown }[] = []
const sends: any[] = [], apiErrors: string[] = []
const queued: { update_id: number; message: object }[] = []
let polls = 0, ack = 0
const result = (value: unknown) => Response.json({ ok: true, result: value })
const tg = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) {
  const path = new URL(req.url).pathname
  if (path === '/file' + tokenPath + '/stand/proof.txt') {
    journal.push({ event: 'download', bot: bot.username })
    return new Response(document)
  }
  if (!path.startsWith(tokenPath + '/')) return new Response(null, { status: 403 })
  const method = path.slice(tokenPath.length + 1)
  const data: any = await req.json().catch(() => ({}))
  switch (method) {
    case 'getMe': return result(bot)
    case 'deleteWebhook': case 'setMyCommands': return result(true)
    case 'getUpdates': {
      polls++
      const offset = Number(data.offset ?? 0)
      for (const row of queued.filter(r => r.update_id >= ack && r.update_id < offset)) {
        journal.push({ event: 'poll-ack', update: row.update_id, offset })
      }
      ack = Math.max(ack, offset)
      await Bun.sleep(70)
      const batch = queued.filter(row => row.update_id >= offset)
      if (batch.length) journal.push({ event: 'getUpdates', bot: bot.username, updates: batch.map(r => r.update_id) })
      return result(batch)
    }
    case 'getFile':
      if (data.file_id !== 'stand-document') break
      journal.push({ event: 'getFile', bot: bot.username })
      return result({ file_id: data.file_id, file_unique_id: 'proof-file', file_path: 'stand/proof.txt' })
    case 'sendChatAction':
      if (String(data.chat_id) !== String(chat.id) || data.action !== 'typing') break
      return result(true)
    case 'sendMessage': case 'editMessageText': {
      const row = { event: method, bot: bot.username, chat: String(data.chat_id), text: data.text,
        messageId: data.message_id ?? 1000 + sends.length }
      journal.push(row); sends.push(row)
      return result({ message_id: row.messageId, text: row.text, entities: data.entities, chat, date: 1, from: bot })
    }
  }
  apiErrors.push(method)
  return Response.json({ ok: false, error_code: 501, description: 'Unexpected fixture call' }, { status: 501 })
} })
function publish(id: number, text: string, attachment = false) {
  journal.push({ event: 'publish', bot: bot.username, chat: chat.id, update: id, text })
  queued.push({ update_id: id, message: { message_id: id, date: Math.floor(Date.now() / 1000), chat,
    from: { id: chat.id, is_bot: false, first_name: chat.first_name },
    ...(attachment ? { caption: text, document: { file_id: 'stand-document', file_unique_id: 'proof-file', file_name: 'proof.txt' } } : { text }) } })
}

const env: NodeJS.ProcessEnv = {
  HOME: home, PATH: process.env.PATH, IAPEER_TEST_SANDBOX: '1', IAPEER_ROOT: iap, IAPEER_PORT: String(reservePort()),
  IAPEER_DAEMON_SOCKET: join(root, 'router.sock'), IAPEER_LAUNCHAGENTS_DIR: join(root, 'agents'), IAPEER_SOCK_DIR: join(root, 's'),
  IAP_BIN: exe, TERM: 'xterm-256color', TMPDIR: root, IAPEER_CODEX_BIN: native, IAPEER_CLAUDE_BIN: native, CODEX_HOME: join(home, '.codex'),
  ANTHROPIC_BASE_URL: provider.url.origin, ANTHROPIC_AUTH_TOKEN: 'synthetic-only', ANTHROPIC_MODEL: 'claude-sonnet-4-5',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1', XDG_CONFIG_HOME: join(home, 'config'), XDG_CACHE_HOME: join(home, 'cache'),
  XDG_DATA_HOME: join(home, 'data'), XDG_STATE_HOME: join(home, 'state'),
  OPENCODE_DISABLE_DEFAULT_PLUGINS: 'true', OPENCODE_DISABLE_MODELS_FETCH: 'true', OPENCODE_DISABLE_AUTOUPDATE: '1',
  TELEGRAM_RUNTIME_IAP_BIN: exe, TELEGRAM_APPROVAL: '0', TELEGRAM_NOTICES: '0',
  ...(process.env.PROOF_TELEGRAM_ACTIVITY === '1' ? {} : { TELEGRAM_ACTIVITY: '0' }),
  ...(expectedActivity ? { TELEGRAM_ACTIVITY_POLL_MS: '50', TELEGRAM_ACTIVITY_EDIT_MS: '80' } : {}),
}
const activity = env.TELEGRAM_ACTIVITY !== '0'
for (const k of Object.keys(process.env)) delete process.env[k]
Object.assign(process.env, env)
const { initPeer } = await import(join(core, 'src/init/index.ts'))
const { writePeerProfileAtomic, systemCaller } = await import(join(core, 'src/identity/index.ts'))
const { upsertPeer } = await import(join(core, 'src/registry/index.ts'))
const { startSupervisorDaemon } = await import(join(core, 'src/supervisor/index.ts'))
const { hostSessionToken, markHostReady, killPtyHost } = await import(join(core, 'src/launch/ptyHost.ts'))
const { loadLifecycleConfig } = await import(join(core, 'src/lifecycle/index.ts'))
const { routeSend } = await import(join(core, 'src/transport/index.ts'))
const { makeWakeFn } = await import(join(core, 'src/daemon/main.ts'))
const { makeContinuityGate } = await import(join(core, 'src/daemon/continuity.ts'))
const { opencodePaths } = await import(join(core, 'src/opencode/config.ts'))
const oc = opencodePaths(peer, { env })
const cfg = loadLifecycleConfig(env)
const read = (file: string) => { try { return readFileSync(file, 'utf8') } catch { return '' } }
const token = () => hostSessionToken(identity, env)
const continuity = () => { const s = read(join(stateDir, identity + '.continuity.json')); return s ? JSON.parse(s) : undefined }
const files = (dir: string): string[] => {
  try { return readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]) }
  catch { return [] }
}
type NativeRef = { launchID: string; sessionID: string; messageID: string }
type NativeInput = { file: string; carrier: string; ref?: NativeRef; seq?: number }
const ocEvents = () => read(oc.events).split('\n').flatMap(line => {
  try {
    const row = JSON.parse(line)
    return row.identity === identity ? [row] : []
  } catch { return [] }
})
const openCodeInputs = (): NativeInput[] => {
  const events = ocEvents()
  const key = (row: any, id: string) => JSON.stringify([row.launchID, row.sessionID, id])
  const user = new Set(events.filter(e => e.type === 'message.updated' && e.properties?.info?.role === 'user')
    .map(e => key(e, e.properties.info.id)))
  const inputs = new Map<string, NativeInput>()
  for (const e of events) {
    const part = e.properties?.part
    if (e.type !== 'message.part.updated' || part?.type !== 'text' || !user.has(key(e, part.messageID))) continue
    const id = key(e, part.messageID)
    if (!inputs.has(id)) inputs.set(id, { file: key(e, ''), carrier: part.text, seq: e.seq,
      ref: { launchID: e.launchID, sessionID: e.sessionID, messageID: part.messageID } })
  }
  return [...inputs.values()]
}
const ocIdle = () => JSON.parse(read(oc.state) || '{}').status === 'idle'
const nativeInputs = (): NativeInput[] => runtime === 'opencode' ? openCodeInputs() : files(runtime === 'codex' ? join(home, '.codex/sessions') : join(home, '.claude/projects')).flatMap(file => {
  if (!file.endsWith('.jsonl')) return []
  return read(file).split('\n').flatMap(line => {
    if (!line) return []
    let row: any
    try { row = JSON.parse(line) } catch { return [] }
    const content = row.message?.content
    const codex = row.type === 'event_msg' && (row.payload?.type === 'user_message' ? row.payload.message
      : row.payload?.type === 'item_completed' && row.payload.item?.type === 'UserMessage'
        ? row.payload.item.content?.filter((part: any) => part.type === 'text').map((part: any) => part.text).join('\n') : '')
    const carrier = runtime === 'codex'
      ? codex
      : row.type === 'user' && (typeof content === 'string' ? content : Array.isArray(content)
        ? content.filter(c => c.type === 'text').map(c => c.text).join('\n') : '')
    return typeof carrier === 'string' && carrier ? [{ file, line, carrier }] : []
  })
})

async function until<T>(label: string, probe: () => T | undefined | false, ms = 65_000): Promise<T> {
  const end = Date.now() + ms
  do { const value = probe(); if (value) return value; await Bun.sleep(70) } while (Date.now() < end)
  throw new Error('Timed out: ' + label)
}
const coreLog = () => read(join(cfg.eventLogDir, 'lifecycle.log'))
const bridgeLog = () => read(join(root, 'telegram.out'))
const inbound = () => bridgeLog().split('\n').flatMap(line => {
  const prefix = 'telegram-runtime inbound '
  return line.startsWith(prefix) ? [JSON.parse(line.slice(prefix.length))] : []
})
// Sandbox the native TUI and its descendants. The bridge cannot run under the
// same Seatbelt profile: macOS forbids executing setuid /bin/ps there, which
// the genuine bridge needs for its bot lock. Its fetch preload is fail-closed.
const nativeWrapper = join(root, 'native')
const localNetwork = '(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote unix-socket) (remote ip "localhost:*"))'
writeFileSync(nativeWrapper, `#!/bin/sh\nexec /usr/bin/sandbox-exec -p ${arg(localNetwork)} ${arg(native)} "$@"\n`, { mode: 0o700 })
env.IAPEER_CODEX_BIN = env.IAPEER_CLAUDE_BIN = env.IAPEER_OPENCODE_BIN = nativeWrapper
Object.assign(process.env, env)
const nativeVersion = Bun.spawnSync([nativeWrapper, '--version'], { env, cwd: root }).stdout.toString().trim()
let daemon: ReturnType<typeof Bun.spawn> | undefined
const cleanup = installProofCleanup(async () => {
  killPtyHost(identity, env); killPtyHost(ownerIdentity, env)
  if (daemon) await stopProofProcess(daemon)
  tg.stop(true); provider.stop(true)
  await Bun.sleep(250)
  rmSync(root, { recursive: true, force: true })
})
try {
  assert(nativeVersion, 'native version was not reported')
  for (const dir of [cwd, ownerCwd, join(home, '.codex'), out]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(home, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, theme: 'dark', bypassPermissionsModeAccepted: true }))
  writeFileSync(join(home, '.codex/config.toml'), `model = "gpt-5.4"\nmodel_provider = "probe"\ncheck_for_update_on_startup = false\n[model_providers.probe]\nname = "Loopback proof only"\nbase_url = "${provider.url.origin}/v1"\nwire_api = "responses"\nrequires_openai_auth = false\nsupports_websockets = false\n`)
  // The actual native tool reads the actual transition snapshot. Its reply is
  // deterministic, but the caller/runtime used for routing come from the snapshot.
  writeFileSync(join(root, 'reply-from-origin.ts'), `
    import assert from 'node:assert/strict'
    import { readFileSync } from 'node:fs'
    import { join } from 'node:path'
    const id = process.argv[2]
    assert(/^[a-f0-9-]{36}$/.test(id))
    const origin = JSON.parse(readFileSync(join(${JSON.stringify(stateDir)},
      ${JSON.stringify(identity + '.continuity-')} + id + '.original.json'), 'utf8'))
    assert.deepEqual(origin.caller, { personality: 'owner', runtime: 'telegram' })
    assert.equal(origin.message, ${JSON.stringify(original)})
    assert.equal(readFileSync(origin.attachments[0], 'utf8'), ${JSON.stringify(document)})
    const child = Bun.spawn([${JSON.stringify(exe)}, 'send', origin.caller.personality,
      '--runtime', origin.caller.runtime, '--message', ${JSON.stringify(reply)}],
      { stdout: 'inherit', stderr: 'inherit' })
    process.exit(await child.exited)
  `)
  if (runtime === 'opencode') {
    assert.equal(nativeVersion, '1.19.3')
    const configHome = join(env.XDG_CONFIG_HOME!, 'opencode')
    mkdirSync(configHome, { recursive: true })
    // Only the pinned plugin dependency seed; no auth or provider config.
    for (const name of ['package.json', 'package-lock.json', 'node_modules']) {
      cpSync(join(openCodeSeed!, name), join(configHome, name), { recursive: true })
    }
    assert.equal(JSON.parse(read(join(configHome, 'node_modules/@opencode-ai/plugin/package.json'))).version, '1.19.3')
    mkdirSync(oc.dir, { recursive: true })
    writeFileSync(oc.config, JSON.stringify({
      model: 'proof/proof', small_model: 'proof/proof', enabled_providers: ['proof'],
      provider: { proof: { npm: '@ai-sdk/openai-compatible', name: 'proof',
        options: { baseURL: provider.url.origin + '/v1', apiKey: 'fixture-only' },
        models: { proof: { name: 'proof', tool_call: true, limit: { context: 100000, output: 1000 } } } } },
    }))
  }
  await initPeer({ cwd, runtime, personality: peer, intelligence: 'artificial', env })
  const agentProfile = { personality: peer, runtime, runtimes: [runtime], intelligence: 'artificial' as const,
    initial_prompt: 'LEGACY_SEED_PROBE', interfaces: { telegram: { bot_username: bot.username } } }
  writePeerProfileAtomic(cwd, agentProfile)
  upsertPeer({ ...agentProfile, cwd }, { env })
  const ownerProfile = { personality: 'owner', runtime: 'telegram', runtimes: ['telegram'], intelligence: 'natural' as const,
    interfaces: { telegram: { user_id: String(chat.id) } } }
  writePeerProfileAtomic(ownerCwd, ownerProfile)
  upsertPeer({ ...ownerProfile, cwd: ownerCwd }, { env })
  const botDir = join(iap, 'runtimes', 'telegram', 'bots', bot.username)
  mkdirSync(botDir, { recursive: true })
  writeFileSync(join(botDir, '.env'), 'TELEGRAM_BOT_TOKEN=7:fixture\n', { mode: 0o600 })
  const doctor = Bun.spawnSync([process.execPath, telegramCli, 'doctor', '--json'], { cwd: ownerCwd, env })
  assert.equal(doctor.exitCode, 0, doctor.stderr.toString())
  assert.equal(JSON.parse(doctor.stdout.toString()).ok, true)
  const preload = join(root, 'bot-api.ts')
  writeFileSync(preload, `
    const nativeFetch = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.origin !== 'https://api.telegram.org' ||
          !/^\\/(?:file\\/)?bot7:fixture\\//.test(url.pathname)) {
        throw new Error('Telegram proof forbids non-fixture fetch')
      }
      return nativeFetch(${JSON.stringify(tg.url.origin)} + url.pathname + url.search, init)
    }
  `)
  daemon = Bun.spawn([exe, 'daemon'], { env, cwd: root,
    stdout: Bun.file(join(root, 'daemon.out')), stderr: Bun.file(join(root, 'daemon.err')) })
  await until('isolated daemon ready', () => read(join(root, 'daemon.err')).includes('daemon READY'))
  const host = await startSupervisorDaemon({ session: ownerIdentity, runtime: 'telegram', runDir,
    serve: { argv: [process.execPath, '--preload', preload, telegramCli, 'run'], cwd: ownerCwd,
      env: env as Record<string, string>, paneLogPath: join(root, 'telegram.out') } })
  assert.equal(host.state, 'started', 'Telegram router did not start')
  markHostReady(ownerIdentity, env)
  await until('bridge polling', () => polls > 1)
  publish(11, warmup)
  const gen1 = await until('warm-up native hosting and turn', () =>
    requestNo > 0 && inbound().some(e => e.evt === 'inbound.ok') && nativeInputs().some(x => x.carrier.includes(warmup)) && token())
  if (runtime === 'opencode') await until('warm-up native idle', ocIdle)
  await Bun.sleep(2000)
  publish(12, original, true)
  const eager = await until('continuation delivered and Telegram reply', () => {
    const record = continuity()
    return record?.phase === 'delivered' && sends.some(r => answerBody(r.text) === reply) && record
  })
  const gen2 = token()
  assert(gen2 && gen2 !== gen1)
  assert.equal(eager.old, gen1)
  assert.equal(eager.newHosting, gen2)
  const origin = JSON.parse(read(join(stateDir, identity + '.continuity-' + eager.id + '.original.json')))
  assert.deepEqual(origin.caller, { personality: 'owner', runtime: 'telegram' })
  assert.equal(origin.message, original)
  assert.equal(origin.topic, undefined, 'this private Telegram ingress has no IAP topic')
  assert.equal(origin.attachments.length, 1)
  assert(!relative(iap, realpathSync(origin.attachments[0])).startsWith('..'))
  assert.equal(read(origin.attachments[0]), document)
  if (runtime === 'opencode') await until('finished continuation native idle', ocIdle)
  await Bun.sleep(2500)
  const park = Bun.spawn([exe, 'self-fresh', '--on-next-input'], { cwd, env: { ...env,
    PEER_IDENTITY: identity, PEER_RUNTIME: runtime, PEER_PERSONALITY: peer, IAPEER_HOST_TOKEN: gen2 },
    stdout: 'pipe', stderr: 'pipe' })
  assert.equal(await park.exited, 0, 'park CLI: ' + await new Response(park.stderr).text())
  const parked = await until('parked without live hosting', () => {
    const record = continuity()
    return record?.phase === 'parked' && !token() && record
  })
  assert.equal(parked.old, gen2)
  const maintenance = await routeSend(systemCaller(), { personality: peer, message: 'MAINTENANCE_MUST_NOT_WAKE' },
    { env, wake: makeWakeFn(cfg, env), continuityGate: makeContinuityGate(cfg, env) })
  assert(!maintenance.ok && maintenance.error.message.includes('maintenance NOT delivered'))
  journal.push({ event: 'core-maintenance-refused-while-parked' })
  const prePolls = polls, preRows = nativeInputs().length, preSends = sends.filter(r => r.event === 'sendMessage').length
  const preWakes = coreLog().split('\n').filter(l => l.includes('ev=wake ')).length
  // Empty Telegram polls are not work. Sample the whole interval, not just its end.
  const quietUntil = Date.now() + 3000
  while (Date.now() < quietUntil) {
    assert.equal(token(), null)
    assert.equal(continuity()?.phase, 'parked')
    assert(!existsSync(join(stateDir, identity + '.stopped')))
    assert.equal(nativeInputs().length, preRows)
    assert.equal(sends.filter(r => r.event === 'sendMessage').length, preSends)
    assert.equal(coreLog().split('\n').filter(l => l.includes('ev=wake ')).length, preWakes)
    await Bun.sleep(80)
  }
  assert(polls > prePolls, 'bridge must continue polling while the target is parked')
  journal.push({ event: 'quiet-while-parked', emptyPolls: polls - prePolls })
  publish(13, parkedInput)
  const gen3 = await until('post-park reply and new hosting', () => sends.some(r => answerBody(r.text) === parkReply) && token())
  assert(gen3 !== gen1 && gen3 !== gen2)
  const parkConsumed = runtime === 'opencode' ? await until('park consumption receipt', () => {
    const r = continuity(); return r?.phase === 'delivered' && r.id === parked.id && r
  }) : undefined
  await until('poll acknowledges all updates', () => ack > 13)
  await Bun.sleep(4500)

  const inputs = nativeInputs()
  const by = (needle: string) => inputs.filter(x => x.carrier.includes(needle))
  const header = `[iapeer continuation v1 id=${eager.id}]`
  const [warm, old, fresh, after] = [warmup, original, header, parkedInput].map(marker => {
    const found = by(marker); assert.equal(found.length, 1, 'native input count: ' + marker); return found[0]!
  }) as [typeof inputs[number], typeof inputs[number], typeof inputs[number], typeof inputs[number]]
  if (runtime === 'opencode') {
    assert.deepEqual(old.ref, origin.opencodeInput)
    assert.deepEqual(fresh.ref, eager.opencodeInput)
    assert.deepEqual(after.ref, parkConsumed.opencodeInput)
    assert.equal(parked.nativeCursor.launchID, fresh.ref?.launchID)
    assert.equal(parked.nativeCursor.sessionID, fresh.ref?.sessionID)
    for (const field of ['launchID', 'sessionID'] as const) assert.equal(new Set([old.ref?.[field], fresh.ref?.[field], after.ref?.[field]]).size, 3)
  }
  assert.equal(warm.file, old.file)
  assert.equal(new Set([old.file, fresh.file, after.file]).size, 3)
  assert.deepEqual(inputs.filter(x => x.file === fresh.file), [fresh], 'continuation must be the only fresh user input')
  assert.deepEqual(inputs.filter(x => x.file === after.file), [after], 'next update must be the first and only post-park user input')
  assert(fresh.carrier.startsWith(header + '\n') && fresh.carrier.includes(note))
  assert(!fresh.carrier.includes('LEGACY_SEED_PROBE') && !after.carrier.includes('LEGACY_SEED_PROBE'))
  assert(!after.carrier.includes('[iapeer continuation v1 id='))
  assert.deepEqual(by(quoted), [fresh], 'quoted envelope must stay in the one native continuation carrier')
  assert.deepEqual(by('MAINTENANCE_MUST_NOT_WAKE'), [])
  for (const row of [old, after]) assert.match(row.carrier, /^<iap from="owner" runtime="telegram"/)
  assert.deepEqual(inbound().map(e => e.evt), Array.from({ length: 3 }, () => ['inbound.start', 'inbound.ok']).flat())
  assert.deepEqual(inbound().filter(e => e.evt === 'inbound.ok').map(e => e.runtime), [runtime, runtime, runtime])
  const delivery = read(join(cfg.eventLogDir, 'delivery.log')).split('\n').filter(l => l.includes('ev=delivery '))
  const ingress = delivery.filter(l => l.includes(`caller=${ownerIdentity} to=${peer} ok=true`))
  const egress = delivery.filter(l => l.includes(`caller=${identity} to=owner rt=telegram ok=true`))
  assert.deepEqual(ingress.map(l => l.match(/\bwoke=(true|false)/)?.[1]), ['true', 'false', 'true'])
  assert.equal(egress.length, 2)
  assert.deepEqual(journal.filter(r => r.event === 'getUpdates').flatMap(r => r.updates), [11, 12, 13])
  assert.deepEqual(journal.filter(r => r.event === 'poll-ack').map(r => r.update), [11, 12, 13])
  assert.deepEqual(apiErrors, [])
  const substantive = sends.filter(r => [reply, parkReply].includes(answerBody(r.text) ?? ''))
  assert.deepEqual(substantive.map(r => [r.event, r.bot, r.chat, answerBody(r.text)]),
    [[ 'sendMessage', bot.username, String(chat.id), reply ], [ 'sendMessage', bot.username, String(chat.id), parkReply ]])
  const firstAnswer = sends.findIndex(r => answerBody(r.text) === reply)
  assert(firstAnswer >= 0)
  const ordinaryFrames = sends.slice(0, firstAnswer).filter(r => r.text.includes(ordinaryLabel)).length
  const rotateFrames = sends.filter(r => r.text.includes(rotateLabel)).length
  if (expectedActivity) {
    assert(ordinaryFrames > 0, 'neighboring real tool gesture must remain visible')
    assert.equal(rotateFrames > 0, expectedActivity === 'visible', 'direct self-fresh visibility at Bot API')
    if (expectedActivity === 'hidden') {
      assert(!sends.some(r => /CONTINUE_PROOF|QUOTED_NOT_AN_INPUT|daemon accepted transition|\[iapeer continuation v1 id=/.test(r.text)),
        'internal continuation text must never reach Bot API')
    }
  }
  const ocToolCalls = runtime === 'opencode' ? [...new Map(ocEvents().flatMap(e => {
    const part = e.properties?.part
    if (e.type !== 'message.part.updated' || e.launchID !== old.ref?.launchID || e.sessionID !== old.ref?.sessionID ||
        part?.type !== 'tool' || part.tool !== 'bash' || part.state?.status === 'pending' || !part.state?.input?.command) return []
    return [[part.id, { command: part.state.input.command as string, description: part.state.input.description as string }]] as const
  })).values()] : undefined
  const oldToolCalls = ocToolCalls?.map(t => t.command) ?? read(old.file).split('\n').flatMap(line => {
    try {
      const row = JSON.parse(line)
      if (runtime === 'claude') return row.type === 'assistant' && Array.isArray(row.message?.content)
        ? row.message.content.filter((c: any) => c.type === 'tool_use' && c.name === 'Bash').map((c: any) => c.input.command) : []
      return row.type === 'response_item' && row.payload?.type === 'function_call' && row.payload.name === 'exec_command'
        ? [JSON.parse(row.payload.arguments).cmd] : []
    } catch { return [] }
  })
  if (expectedActivity) assert.deepEqual(oldToolCalls.filter(cmd => [ordinaryCommand, rotateCommand].includes(cmd)), [ordinaryCommand, rotateCommand])
  const activityWrites = bridgeLog().split('\n').filter(l => l.startsWith('telegram-runtime activity ') && l.includes('"evt":"edit"')).length
  assert.equal(sends.length - substantive.length, activity ? activityWrites : 0, 'unexpected message/banner or edit')
  const actions = coreLog().split('\n').filter(l => l.includes('ev=session-continuity')).map(l => l.match(/\baction=([a-z-]+)/)?.[1])
  assert.deepEqual(actions, ['closing', 'ready', 'sending', 'delivered', 'closing', 'parked', 'park-consumed'])
  const report = { runtime, nativeVersion,
    continuityActivity: expectedActivity && { expectedActivity, ordinaryFrames, rotateFrames, quotedSubstantiveReply: true }, bun: Bun.version, activity, iapeerBinarySHA256: fileSHA256(exe),
    telegramCliSHA256: fileSHA256(telegramCli),
    packages: [core, dirname(dirname(telegramCli))].map(dir => JSON.parse(read(join(dir, 'package.json'))).version),
    original: { caller: origin.caller, attachmentVerified: true, userRows: 1 },
    continuity: { actions, eagerReplies: 1, parkReplies: 1, parkQuietMs: 3000, maintenanceRefused: true, activityWrites,
      unexpectedChatWrites: sends.length - substantive.length - activityWrites } }
  const clean = (carrier: string) => carrier.replaceAll(root, '<ISOLATED_ROOT>').replaceAll(eager.id, '<CONTINUATION_ID>')
  const selected = [warm, old, fresh, after].map((row, i) => ({
    generation: [1, 1, 2, 3][i], carrier: clean(row.carrier),
    seq: row.seq, nativeRef: row.ref,
  }))
  const artifact = { report, botApi: journal.map(row => typeof row.text === 'string' ? { ...row, text: row.text.replaceAll(exe, '<CORE_BIN>') } : row),
    inbound: inbound(), coreDelivery: [...ingress, ...egress].sort(), native: selected,
    nativeOldToolCalls: oldToolCalls.map(cmd => clean(cmd.replaceAll(exe, '<CORE_BIN>'))),
    nativeOldBashDescriptions: ocToolCalls?.map(t => t.description),
    nativeContinuityReceipts: runtime === 'opencode' ? { original: origin.opencodeInput, eager: eager.opencodeInput, afterPark: parkConsumed.opencodeInput } : undefined }
  writeFileSync(join(out, `${runtime}.telegram${activity ? '-activity' : ''}${expectedActivity ? '-' + expectedActivity : ''}.json`), JSON.stringify(artifact, null, 2) + '\n', { mode: 0o600 })
  console.log(JSON.stringify(report))
} catch (error) {
  console.error(JSON.stringify({ journal, apiErrors, rotated, replied, parkReplied, requestNo, continuity: continuity() }))
  console.error('Isolated logs:', read(join(root, 'daemon.err')).slice(-4500), bridgeLog().slice(-6000), coreLog().slice(-4000))
  const pane = join(iap, 'logs', 'lifecycle', identity + '.log')
  console.error('Native pane tail:', read(pane).slice(-2000))
  if (runtime === 'opencode') console.error('OpenCode state:', read(oc.state), 'journal tail:', read(oc.events).slice(-4500))
  throw error
} finally {
  await cleanup.run()
}
