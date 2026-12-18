// bun scripts/proof-sender-footer.ts [path-to-0.31.18]
// Real CLI stdin, no Telegram updates, network, credentials, models or daemon.
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

async function run(name: string, id: string, intelligence: string, before = false) {
  const root = mkdtempSync(join(tmpdir(), 'tg-sign-'))
  const path = (file: string) => join(root, file)
  const put = (file: string, value: unknown) => {
    mkdirSync(dirname(path(file)), { recursive: true })
    writeFileSync(path(file), typeof value === 'string' ? value : JSON.stringify(value))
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
