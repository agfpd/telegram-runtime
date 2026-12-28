// bun scripts/proof-sender-footer.ts [path-to-0.31.18]
// Real CLI stdin, no Telegram updates, network, credentials, models or daemon.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

async function run(name: string, id: string, intelligence: string, before = false) {
  const root = mkdtempSync(join(tmpdir(), 'tg-sign-'))
  const path = (file: string) => join(root, file)
  const put = (file: string, value: unknown) => {
    mkdirSync(dirname(path(file)), { recursive: true })
    writeFileSync(path(file), typeof value === 'string' ? value : JSON.stringify(value), { mode: 0o600 })
  }
  const source = { personality: 'sender', intelligence: 'artificial', runtime: 'codex', cwd: path('sender'),
    runtimes: ['codex','claude','opencode'], interfaces: { telegram: { bot_username: 'proof_bot' } } }
  const target = { personality: name, intelligence, default_runtime: 'web', runtimes: ['telegram', 'web'],
    cwd: path(name), interfaces: { telegram: { user_id: id } } }
  put(name + '/.iapeer/peer-profile.json', target)
  put('iap/peers-profiles.json', { version: 2, peers: [source, target, { ...target, personality: 'other',
    cwd: path('other'), interfaces: { telegram: { user_id: '999' } } }] })
  put('iap/runtimes/telegram/bots/proof_bot/.env', 'TELEGRAM_BOT_TOKEN=7:fake\n')
  put('preload.ts', String.raw`
    import {appendFileSync} from 'node:fs'
    globalThis.fetch = async (url, init) => {
      const method = String(url).split('/').pop()
      const ok = result => Response.json({ok:true,result})
      if(method==='getUpdates') return new Promise(()=>{})
      if(method==='getMe')return ok({id:7,is_bot:true,username:'proof_bot',first_name:'Fixture'})
      if(method==='sendMessage'){
        const body=JSON.parse(init.body)
        appendFileSync(process.env.HOME+'/messages',JSON.stringify(body)+'\n')
        return ok({...body,message_id:1})
      }
      return ok(true)
    }
  `)
  const base = before ? resolve(process.argv[2]) : process.cwd()
  const proc = Bun.spawn([process.execPath, '--preload', path('preload.ts'), join(base,'src/cli.ts'), 'run'], {
    cwd: target.cwd, env: { HOME: root, IAPEER_ROOT: path('iap'), PATH: '/usr/bin:/bin',
      TELEGRAM_TYPING: '0', TELEGRAM_ACTIVITY: '1', TELEGRAM_APPROVAL: '0', TELEGRAM_NOTICES: '0',
      TELEGRAM_RUNTIME_IAP_BIN: '/usr/bin/false', TELEGRAM_RUNTIME_IAPEER_BIN: '/usr/bin/false' },
    stdin: 'pipe', stderr: Bun.file(path('log')), stdout: 'ignore',
  })
  let count = 0
  const send = async (runtime: string, body: string, signature: string) => {
    proc.stdin.write('<iap from="sender" runtime="' + runtime + '" intelligence="artificial"><msg>**' + body + '**</msg></iap>\n')
    await proc.stdin.flush()
    const end = Date.now() + 5000
    while (true) {
      let lines: string[] = []
      try { lines = readFileSync(path('messages'), 'utf8').trim().split('\n') } catch {}
      if (lines.length > count) {
        const row = JSON.parse(lines[count++])
        assert.equal(row.chat_id, id)
        assert.deepEqual(row.entities, [{ type: 'bold', offset: 0, length: body.length }])
        assert.equal(row.text, intelligence !== 'natural' ? body : body + (before ? '\n\n' : '\n────────\n') + signature)
        if (body === 'First') console.log(row.text)
        return
      }
      assert(Date.now() < end, readFileSync(path('log'), 'utf8'))
      await Bun.sleep(20)
    }
  }
  try {
    const stamp = (delta = 0) => new Date(Date.now() + delta).toISOString()
    const reset = (Math.floor(Date.now() / 86400000) + 2) * 86400 + 6 * 3600
    const date = new Date(reset * 1000).toISOString()
    const limits = '\n7d 25% ↻ ' + date.slice(8,10) + '.' + date.slice(5,7) + ' 09:00'
    const rollout = '.codex/sessions/rollout-1.jsonl'
    const usage = (input_tokens: number, delta = 0, model_context_window?: number) => JSON.stringify({ type: 'event_msg', timestamp: stamp(delta),
      payload: { type: 'token_count', info: { model_context_window, last_token_usage: { input_tokens } },
        rate_limits: { limit_id: 'codex', primary: { used_percent: 75, window_minutes: 10080, resets_at: reset } } } }) + '\n'
    const header = (personality: string) => JSON.stringify({type:'session_meta', payload:{cwd:source.cwd,
      source:'cli',model_provider:'openai',base_instructions:{text:'---\npersonality: "' + personality + '"\n---'}}})+'\n'
    const input = JSON.stringify({ type:'response_item', payload:{ role:'user', type:'message', content:[
      {type:'input_text',text:'<iap from="worker" runtime="codex"><msg>done</msg></iap>'}]}})+'\n'
    const turn = (turn_id: string, model: string, effort?: string) =>
      JSON.stringify({ type: 'event_msg', timestamp: stamp(), payload: { type: 'task_started', turn_id } }) + '\n' +
      JSON.stringify({ type: 'turn_context', timestamp: stamp(), payload: { turn_id, model, effort, cwd: source.cwd } }) + '\n'
    put(rollout, header('sender') + turn('a', 'sample-6.3', 'medium') + input + usage(215970, 0, 258400))
    put('.codex/sessions/rollout-other.jsonl', header('other') + usage(999999))
    await send('codex','First',(before ? 'Codex · 216k/258k · sample-6.3 · medium' : 'Codex · sample-6.3 · medium\n216k/258k') + (before ? limits : ' · ' + limits.slice(1)))
    appendFileSync(path(rollout), turn('b', 'other-2') + usage(162044))
    await send('codex','Second',(before ? 'Codex · 162k · other-2' : 'Codex · other-2\n162k') + (before ? limits : ' · ' + limits.slice(1)))
    put(rollout, header('sender') + usage(123, -61000) + usage(456, 60000))
    await send('codex','Stale','Codex')
    put(rollout, header('sender') + usage(123))
    put('.codex/sessions/rollout-two.jsonl', header('sender') + usage(456))
    await send('codex','Ambiguous','Codex')
    if (!before) {
      // Simulate a remote TUI resuming a root. Give the supervisor, owner
      // and TUI real, distinct start tokens from this fixture only.
      const owner = Bun.spawn(['/bin/sleep', '60'])
      try {
        const token = (pid: number) => execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)],
          { encoding: 'utf8', env: { LC_ALL: 'C' } }).trim()
        const identity = 'codex-sender', dir = 'iap/state/supervisor/'
        const ledger = dir + 'dialog/' + identity + '/bindings.json'
        const generation = crypto.randomUUID(), epoch = crypto.randomUUID()
        const threadId = crypto.randomUUID(), child = crypto.randomUUID()
        const file = (id: string) => '.codex/sessions/rollout-' + id + '.jsonl'
        const meta = { ...JSON.parse(header('sender')).payload, source: 'vscode', originator: 'codex-tui',
          thread_source: 'user', id: threadId, session_id: threadId }
        mkdirSync(source.cwd, { recursive: true })
        const startedAt = Date.now()
        const prior = JSON.stringify({ type: 'session_meta', payload: meta }) + '\n' + turn('a', 'earlier')
        // Force the turn_context lookup to walk back past the 512 KiB tail.
        const padding = (JSON.stringify({ type: 'response_item', timestamp: stamp(), payload:
          { type: 'custom_tool_call_output', output: 'x'.repeat(65536) } }) + '\n').repeat(9)
        const metrics = usage(190023, 0, 258400)
        const prefix = prior + turn('b', 'managed', 'medium') + padding + metrics
        put(file(threadId), prefix + usage(230456, 0, 258400))
        const st = statSync(path(file(threadId)))
        const binding = { identity, peer: source.personality, generation, epoch, threadId, cwd: source.cwd,
          path: path(file(threadId)), fileKey: st.dev + ':' + st.ino, startedAt,
          hostToken: 'host:' + process.pid + ' ' + token(process.pid),
          ownerPid: owner.pid, ownerToken: token(owner.pid), tuiPid: proc.pid, tuiToken: token(proc.pid),
          from: Buffer.byteLength(prior), observedTo: Buffer.byteLength(prefix) }
        const bind = (interval: typeof binding) => put(ledger, { version: 1, identity, generation, active: epoch, intervals: [interval] })
        put(dir + identity + '.serve.json', { env: { PEER_IDENTITY: identity, PEER_RUNTIME: 'codex', IAPEER_CODEX_DIALOG: '1' } })
        put(dir + identity + '.pid', binding.hostToken.slice('host:'.length) + '\n')
        bind(binding)
        // A fresher child shares the session ID. Leave exactly one CLI
        // match too, so an accidental legacy fallback would be visible.
        put(file(child), JSON.stringify({ type: 'session_meta', payload: { ...meta, id: child, parent_thread_id: threadId,
          thread_source: 'subagent', source: { subagent: { thread_spawn: { parent_thread_id: threadId } } } } }) +
          '\n' + turn('c', 'child') + usage(52111))
        rmSync(path('.codex/sessions/rollout-two.jsonl'))
        put(rollout, header('sender') + turn('d', 'competing') + usage(165000))
        const summary = 'Codex · managed\n190k/258k · ' + limits.slice(1)
        await send('codex', 'Managed', summary)
        // Nothing before the current epoch is eligible, not even a model.
        bind({ ...binding, from: binding.observedTo - Buffer.byteLength(metrics + padding) })
        await send('codex', 'Isolated', 'Codex\n190k/258k · ' + limits.slice(1))
        for (const [label, change] of Object.entries({
          Replaced: { fileKey: '0:0' }, WrongEpoch: { epoch: crypto.randomUUID() },
          StaleHost: { ownerToken: 'stale' }, Switched: { startedAt: Date.now() + 60000 },
          Partial: { observedTo: binding.observedTo - 1 },
        })) {
          bind({ ...binding, ...change })
          await send('codex', label, label === 'Partial' ? 'Codex · managed' : 'Codex')
        }
        bind(binding)
        // Equal-length header changes keep the inode and byte fences intact.
        put(file(threadId), prefix.replace('"codex-tui"', '"editor-ui"'))
        await send('codex', 'Editor', 'Codex')
        put(file(threadId), prefix.replace('"vscode"', '"cli"   '))
        await send('codex', 'ResumedCLI', summary)
        const closed = prefix + JSON.stringify({ type: 'event_msg', timestamp: stamp(),
          payload: { type: 'task_complete', turn_id: 'b' } }) + '\n'
        put(file(threadId), closed)
        bind({ ...binding, observedTo: Buffer.byteLength(closed) })
        await send('codex', 'Completed', 'Codex')
        rmSync(path(ledger))
        await send('codex', 'Missing', 'Codex')
      } finally {
        owner.kill()
        await owner.exited
      }
    }
    const project = source.cwd.replace(/[^a-zA-Z0-9]/g, '-')
    put('.claude/projects/' + project + '/active.jsonl', JSON.stringify({type:'assistant', cwd:source.cwd,
      sessionId:'active',timestamp:stamp(),message:{model:"sample-claude",usage:{input_tokens:42,cache_read_input_tokens:1000}}})+'\n')
    await send('claude','Switch',before ? 'Claude Code · 1k · sample-claude' : 'Claude Code · sample-claude\n1k')
    const state = { identity:'opencode-sender', launchID:'launch', sessionID:'ses_main', cwd:source.cwd }
    put('iap/state/opencode/sender/state.json', state)
    put('iap/state/opencode/sender/events.jsonl', JSON.stringify({...state,schema:1,seq:1,time:Date.now(),
      type:'message.updated',properties:{info:{role:'assistant',modelID:'example/oc',tokens:{input:100,cache:{read:200}}}}})+'\n')
    await send('opencode','Journal',before ? 'OpenCode · 0k · example/oc' : 'OpenCode · example/oc\n0k')
    assert.equal(readFileSync(path('messages'),'utf8').trim().split('\n').length, count)
    console.log(before ? '0.31.18' : 'candidate', name, intelligence, id, count, 'OK')
  } finally {
    proc.kill('SIGKILL')
    await proc.exited
    rmSync(root,{recursive:true,force:true})
  }
}
if (process.argv[2]) await run('sky','101','natural',true)
await run('sky','101','natural')
await run('river','202','natural')
await run('machine','303','artificial')
