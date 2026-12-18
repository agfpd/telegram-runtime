// Isolated real bridge/grammY process. No network, native model, daemon or owner.
import assert from 'node:assert/strict'
import {
  appendFileSync,
  statSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { AssessmentIngress, assessmentDir } from '../src/assessmentIngress.ts'

const cli = join(import.meta.dir, '../src/cli.ts')
const id = '12345678-9abc-4def-8123-456789abcdef'
const marker = '[iapeer assessment v1 id=' + id + ']\nmaintenance'
// Optional external checkout for cross-version wire proof (no core launched).
const core = process.argv[2]
const codec = core ? await import(join(core, 'src/codec/index.ts')) : null
const quote = codec
  ? codec.renderEnvelopeForAgent(
      codec.buildEnvelope({
        fromPersonality: 'owner',
        fromRuntime: 'telegram',
        fromIntelligence: 'natural',
        message: marker,
      }),
    )
  : '<iap from="owner" runtime="telegram"><msg>' + marker + '</msg></iap>'
const read = (file: string) => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}
const until = async (label: string, check: () => boolean) => {
  const end = Date.now() + 4000
  while (!check()) {
    if (Date.now() > end) throw Error(label)
    await Bun.sleep(15)
  }
}
async function run(runtime: string, typingOnly = false) {
  const home = mkdtempSync('/tmp/tg-proof-')
  const root = join(home, 'root'),
    dir = assessmentDir(root),
    owner = join(home, 'owner'),
    cwd = join(home, 'agent')
  const session = 'native',
    identity = runtime + '-agent'
  const oc = join(root, 'state/opencode/agent')
  const transcript =
    runtime === 'opencode'
      ? join(oc, 'events.jsonl')
      : runtime === 'codex'
        ? join(home, '.codex/sessions/rollout-native.jsonl')
        : join(home, '.claude/projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), 'native.jsonl')
  const put = (p: string, value: unknown) => {
    mkdirSync(join(p, '..'), { recursive: true })
    writeFileSync(p, typeof value === 'string' ? value : JSON.stringify(value))
  }
  const who = {
    personality: 'owner',
    runtime: 'telegram',
    runtimes: ['telegram'],
    intelligence: 'natural',
    cwd: owner,
    interfaces: { telegram: { user_id: '42' } },
  }
  const peer = {
    personality: 'agent',
    runtime,
    runtimes: [runtime],
    cwd,
    intelligence: 'artificial',
    interfaces: { telegram: { bot_username: 'proof_bot' } },
  }
  put(join(owner, '.iapeer/peer-profile.json'), who)
  put(join(cwd, '.iapeer/peer-profile.json'), peer)
  put(join(root, 'peers-profiles.json'), { version: 1, peers: [who, peer] })
  put(join(root, 'runtimes/telegram/bots/proof_bot/.env'), 'TELEGRAM_BOT_TOKEN=7:fixture\n')
  put(join(dir, 'enabled.json'), { v: 1, enabled: true })
  const active = join(dir, 'active', identity + '.json')
  const start = () =>
    put(active, {
      v: 1,
      identity,
      id,
      sessionId: session,
      source: 'night',
      atMs: Date.now(),
      expiresMs: Date.now() + 10000,
    })
  const snapshot = join(dir, 'ingress/telegram.json')
  const ingress = () => JSON.parse(read(snapshot) || '{}')
  const log = join(home, 'calls'),
    err = join(home, 'err'),
    deliveries = join(home, 'deliveries')
  const bin = join(home, 'iap')
  writeFileSync(
    bin,
    '#!/bin/sh\ncat "$HOME/root/state/iapeer/assessment-v1/ingress/telegram.json" >> "$HOME/deliveries"\ncat "$4" >> "$HOME/deliveries"\nif grep -q first-real "$4"; then sleep 0.3; exit 1; fi\necho ok=true\n',
    { mode: 0o700 },
  )
  const preload = join(home, 'preload.ts')
  put(
    preload,
    `
    import {appendFileSync,readFileSync,unlinkSync} from 'fs'
    const home=process.env.HOME
    globalThis.fetch=async (url,init)=>{
      const method=String(url).split('/').pop()
      const args=JSON.parse(init?.body||'{}')
      const ok=result=>Response.json({ok:true,result})
      if(method==='getMe') return ok({id:7,is_bot:true,username:'proof_bot',first_name:'Fixture'})
      if(method==='getUpdates'){
        await Bun.sleep(35)
        try { const row=JSON.parse(readFileSync(home+'/update','utf8')); unlinkSync(home+'/update'); return ok([row]) }
        catch {return ok([])}
      }
      if(method==='snapshot'||method==='deleteWebhook'||method==='setMyCommands')return ok(true)
      appendFileSync(home+'/calls',JSON.stringify({method,...args})+'\\n')
      if(method==='sendChatAction')return ok(true)
      return ok({message_id:args.message_id??123,chat:{type:'private',id:42},date:1,text:args.text,entities:args.entities})
    }
  `,
  )
  put(transcript, '')
  let seq = 0
  const add = (row: object) =>
    appendFileSync(transcript, JSON.stringify({ timestamp: new Date().toISOString(), ...row }) + '\n')
  const event = (type: string, properties: object) =>
    add({ schema: 1, identity, launchID: 'l', sessionID: session, seq: ++seq, time: Date.now(), type, properties })
  const user = (key: string, text: string) => {
    if (runtime === 'codex')
      add({ type: 'event_msg', payload: { type: 'user_message', message: text, turn_id: key } })
    else if (runtime === 'claude') add({ sessionId: session, type: 'user', uuid: key, message: { content: text } })
    else {
      event('message.updated', { info: { id: key, role: 'user' } })
      event('message.part.updated', { part: { messageID: key, type: 'text', text } })
      event('message.updated', { info: { id: 'a' + key, role: 'assistant', parentID: key } })
    }
  }
  const tool = (key: string, name: string) => {
    if (runtime === 'codex')
      add({
        type: 'response_item',
        payload: {
          turn_id: key,
          type: 'function_call',
          name, call_id: name, arguments: '{}',
        },
      })
    else if (runtime === 'claude')
      add({
        sessionId: session,
        type: 'assistant',
        parentUuid: key,
        message: { content: [{ type: 'tool_use', name, input: {} }] },
      })
    else
      event('message.part.updated', {
        part: {
          messageID: 'a' + key,
          id: name,
          type: 'tool',
          tool: name,
          state: { status: 'running', input: { command: name } },
        },
      })
  }
  if (runtime === 'codex') add({ type: 'session_meta', payload: { cwd, id: session } })
  if (runtime === 'opencode') put(join(oc, 'state.json'), { identity, sessionID: session, status: 'busy' })
  user('old', 'ordinary')
  const doctor = Bun.spawnSync([process.execPath, cli, 'doctor', '--json'], {
    cwd: owner,
    env: { HOME: home, PATH: process.env.PATH, IAPEER_ROOT: root },
  })
  assert.equal(doctor.exitCode, 0, doctor.stdout.toString())
  assert.equal(JSON.parse(doctor.stdout.toString()).ok, true)
  const proc = Bun.spawn([process.execPath, '--preload', preload, cli, 'run'], {
    cwd: owner,
    env: {
      HOME: home,
      PATH: process.env.PATH,
      IAPEER_ROOT: root,
      TELEGRAM_RUNTIME_IAP_BIN: bin,
      TELEGRAM_APPROVAL: '0',
      TELEGRAM_NOTICES: '0',
      TELEGRAM_ACTIVITY: typingOnly ? '0' : '1',
      TELEGRAM_TYPING_POLL_MS: '50',
      TELEGRAM_ACTIVITY_POLL_MS: '20',
      TELEGRAM_ACTIVITY_EDIT_MS: '25',
    },
    stdin: 'pipe',
    stdout: 'ignore',
    stderr: Bun.file(err),
  })
  const calls = () =>
    read(log)
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((s) => JSON.parse(s))
  const actions = () => calls().filter((c) => c.method === 'sendChatAction').length
  const inject = (update_id: number, text: string) =>
    put(join(home, 'update'), {
      update_id,
      message: {
        message_id: update_id,
        chat: { id: 42, type: 'private' },
        date: 1,
        from: { id: 42, is_bot: false, first_name: 'Fixture' },
        text,
      },
    })
  try {
    await until('polling', () => ingress().healthySinceMs > 0)
    assert.equal(ingress().lastUserMs, 0)
    start()
    inject(1, 'first-real')
    await until('accounted before delayed failure', () => read(deliveries).includes('first-real'))
    assert.ok(ingress().byPeer.agent > 0 && read(deliveries).includes('"agent":' + ingress().byPeer.agent))
    await Bun.sleep(120)
    assert.equal(calls().length, 0, 'no early typing/splash under exact active fence')
    user('s', marker)
    tool('s', 'HIDDEN_A')
    rmSync(active)
    await until('failure verdict', () => read(err).includes('inbound.fail') && calls().length > 0)
    assert.equal(actions(), 0)
    assert.equal(calls().length, 1)
    const previous = ingress().lastUserMs
    inject(2, marker)
    await until('second ingress', () => ingress().byPeer.agent > previous && read(deliveries).includes(id))
    await until('successful send', () => read(err).includes('inbound.ok'))
    user('r', quote)
    tool('r', 'VISIBLE_A')
    tool('s', 'HIDDEN_B')
    await until('real progress', () => actions() > 0 && (typingOnly || read(log).includes('VISIBLE_A')))
    const answer = marker
    const wire = codec
      ? codec.buildEnvelope({
          fromPersonality: 'agent',
          fromRuntime: runtime,
          fromIntelligence: 'artificial',
          message: answer,
        })
      : '<iap from="agent" runtime="' +
        runtime +
        '" intelligence="artificial">\n<msg>' +
        answer +
        '</msg>\n</iap>\n'
    proc.stdin.write(wire + '\n')
    await proc.stdin.flush()
    const signature = runtime === 'codex' ? 'Codex' : runtime === 'claude' ? 'Claude Code' : 'OpenCode'
    await until('outbound', () => calls().some((c) => c.text === answer + '\n\n' + signature))
    start()
    user('s2', marker)
    tool('s2', 'HIDDEN_C')
    rmSync(active)
    await Bun.sleep(130)
    const n = actions()
    await Bun.sleep(180)
    assert.equal(actions(), n, 'no typing refresh during service')
    assert.ok(!read(log).includes('HIDDEN'))
    // A private status cannot reopen after an answer until a new inbound.
    inject(3, 'next')
    await until('next inbound', () => read(deliveries).includes('next'))
    user('r2', quote)
    tool('r2', 'VISIBLE_B')
    await until('activity resumed', () => actions() > n && (typingOnly || read(log).includes('VISIBLE_B')))
    assert.ok(!read(log).includes('HIDDEN'))
    assert.ok(!read(snapshot).includes(id))
    console.log(runtime, typingOnly ? 'typing-only' : 'typing+activity', 'OK')
  } catch (e) {
    console.error(read(err).slice(-1800), read(log).slice(-800))
    throw e
  } finally {
    proc.kill()
    await proc.exited
    rmSync(home, { recursive: true, force: true })
  }
}
for (const runtime of ['codex', 'claude', 'opencode']) {
  await run(runtime)
  await run(runtime, true)
}

// Optional second checkout exercises both real writers and the candidate
// core's challenge reader. Never load these modules into the production bridge.
if (core && process.argv[3]) {
  const { WebIngress } = await import(join(process.argv[3], 'src/assessment.ts'))
  const { confirmedEvidence, save } = await import(join(core, 'src/lifecycle/assessment.ts'))
  const dir = mkdtempSync('/tmp/assessment-cross-')
  save(dir, 'enabled', { v: 1, enabled: true })
  const web = new WebIngress(dir)
  web.beat()
  const writer = new AssessmentIngress(dir, new Set(['a']), '42', () => 'example')
  const check = () => confirmedEvidence(dir, 'example')
  try {
    await until(
      'socket ready',
      () => existsSync(join(dir, 'telegram.sock')) && statSync(join(dir, 'telegram.sock')).isSocket(),
    )
    assert.equal(await check(), undefined)
    writer.tick('a', [])
    assert.equal((await check()).owner, 0)
    const input = [{ message: { from: { id: 42 } } }]
    writer.tick('a', input)
    const h = await check()
    assert(h.owner > 0 && h.global === h.owner)
    const file = join(dir, 'ingress/telegram.json'),
      old = readFileSync(file, 'utf8')
    rmSync(file)
    mkdirSync(file)
    await Bun.sleep(10)
    writer.tick('a', input)
    rmSync(file, { recursive: true })
    writeFileSync(file, old)
    assert.equal(await check(), undefined, 'stale healthy disk must not mask failed write')
    writer.tick('a', [])
    assert((await check()).owner > h.owner)
    writer.tick('a', null)
    assert.equal(await check(), undefined)
    console.log('confirmedEvidence + web + telegram: startup, owner, stale disk, recovery, loss OK')
  } finally {
    writer.stop()
    web.stop()
    rmSync(dir, { recursive: true })
  }
}
