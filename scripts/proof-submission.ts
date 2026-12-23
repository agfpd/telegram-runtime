// bun scripts/proof-submission.ts /absolute/path/to/iapeer-source
// Real bridge, grammY, CLI, daemon, PTY and native receipt; fake Telegram
// and Codex. No model, network, installation, host peers or credentials.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { Database } from 'bun:sqlite'

assert(process.argv[2], 'pass the core source root')
const before = process.argv.includes('--before-admission')
const review = process.argv.includes('--review')
const core = resolve(process.argv[2])
const bin = join(core, 'bin/iapeer')
const { SubmissionStore } = await import(join(core, 'src/daemon/submissionStore.ts'))
const home = realpathSync(mkdtempSync('/tmp/tgs-'))
const path = (file: string) => join(home, file)
const read = (file: string) => existsSync(path(file)) ? readFileSync(path(file), 'utf8') : ''
const put = (file: string, body: unknown, mode = 0o600) => {
  mkdirSync(dirname(path(file)), { recursive: true })
  writeFileSync(path(file), typeof body === 'string' ? body : JSON.stringify(body), { mode })
}
const until = async (label: string, check: () => boolean, timeout = 15000) => {
  const end = Date.now() + timeout
  while (!check()) {
    if (Date.now() >= end) throw Error(label)
    await Bun.sleep(20)
  }
}
const port = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
const env = {
  HOME: home, IAPEER_ROOT: path('iap'), IAPEER_TEST_SANDBOX: '1', IAPEER_SOCK_DIR: path('s'),
  IAPEER_LAUNCHAGENTS_DIR: path('agents'), IAPEER_DAEMON_SOCKET: path('router.sock'),
  IAPEER_PORT: String(port.port), IAPEER_CODEX_BIN: path('mock'), CODEX_HOME: path('.codex'),
  PATH: dirname(process.execPath) + ':/usr/bin:/bin', IAPEER_BIN_DIR: path('bin'),
  IAPEER_READY_GATE_SECS: '6', IAPEER_BOOT_DEADLINE_SECS: '8',
}
port.stop()
for (const d of ['bin', 's', 'agents', '.codex/sessions']) mkdirSync(path(d), { recursive: true })
const owner = { personality: 'owner', cwd: path('owner'), runtime: 'telegram', runtimes: ['telegram'],
  intelligence: 'natural', interfaces: { telegram: { user_id: '42' } } }
const peer = { personality: 'agent', cwd: path('agent'), runtime: 'codex', runtimes: ['codex'],
  intelligence: 'artificial', interfaces: { telegram: { bot_username: 'proof_bot', activity: true } } }
for (const p of [owner, peer]) put(p.personality + '/.iapeer/peer-profile.json', { ...p, default_runtime: p.runtime })
put('iap/peers-profiles.json', { version: 2, peers: [owner, peer] })
put('iap/runtimes/telegram/bots/proof_bot/.env', 'TELEGRAM_BOT_TOKEN=7:fixture\n')
if (review) put('agent/hide-A', '1')
put('mock', '#!/bin/sh\nexec "' + process.execPath + '" "$HOME/fixture.mjs" "$@"\n', 0o700)
put('fixture.mjs', String.raw`
import fs from 'node:fs'
import {basename} from 'node:path'
if(!process.stdin.isTTY) process.exit(1)
process.stdin.setRawMode(true)
const peer=basename(process.cwd()), id=peer+'-native', home=process.env.HOME+'/.codex'
const log=s=>fs.appendFileSync('events',s+'\n')
const file=home+'/sessions/rollout-'+id+'.jsonl'
const resume=process.argv.includes('resume')
const exists=fs.existsSync(file)
log((resume?'resume:'+process.argv[process.argv.indexOf('resume')+1]:'fresh')+':'+Number(exists))
if(exists!==resume) process.exit(9)
const fd=fs.openSync(file,'a')
let buffer=''
const row=(type,payload)=>fs.writeSync(fd,JSON.stringify({type,timestamp:new Date().toISOString(),payload})+'\n')
if(!exists) row('session_meta',{id,cwd:process.cwd(),source:'cli',model_provider:'openai'})
else row('event_msg',{type:'resume'})
process.stdout.write('\x1b[H\x1b[2K› \x1b[2mAsk anything\x1b[0m\r\nready')
process.stdin.on('data',b=>{
 buffer+=b
 if(!buffer.endsWith('\r'))return
 if(!/^\x1b\[200~[^\x1b]*\x1b\[201~\r$/.test(buffer))process.exit(3)
 const text=buffer.slice(6,-7);buffer=''
 const turn=/probe-([A-Z])/.exec(text)[1]
 log('paste+CR:'+turn)
 if(turn==='A' && fs.existsSync('hide-A'))return
 const event=(type,extra={})=>row('event_msg',{type,turn_id:turn,...extra})
 event('task_started')
 row('turn_context',{turn_id:turn,model:'sample-'+turn,effort:turn==='B'?'medium':'low'})
 row('response_item',{type:'message',role:'user',content:[{type:'input_text',text}]})
 event('item_completed',{item:{type:'UserMessage',content:[{type:'text',text}]}})
 fs.appendFileSync(home+'/history.jsonl',JSON.stringify({session_id:id,text})+'\n')
 row('response_item',{type:'function_call',name:'ACTION_'+turn,call_id:turn})
 event('token_count',{info:{model_context_window:272000,last_token_usage:{input_tokens:turn==='B'?47967:12345}}})
 event('task_complete',{last_agent_message:'ok',completed_at:Date.now()/1000})
})
`)
put('shim', `#!/bin/sh
echo "$1 $2" >> "$HOME/cli"
if [ "$3" = --release ] && [ ! -f "$HOME/released" ]; then
  "$CORE" "$@" > "$HOME/released" 2>> "$HOME/errors" || exit 1
  exit 1
fi
if [ "$1" = submit ] && [ ! -f "$HOME/dropped" ]; then
  echo "$4" > "$HOME/id"
  if [ "$BEFORE" = 1 ]; then touch "$HOME/dropped"; exit 1; fi
  "$CORE" "$@" > "$HOME/reply" 2>> "$HOME/errors" || exit 1
  touch "$HOME/dropped"
  exit 1
fi
exec "$CORE" "$@" 2>> "$HOME/errors"
`, 0o700)
put('preload.ts', String.raw`
import {existsSync,appendFileSync,writeFileSync} from 'node:fs'
const p = f => process.env.HOME + '/' + f
const chat={id:42,type:'private'}, from={id:42,first_name:'Alex',is_bot:false}
const update=(id,fields)=>({update_id:id,message:{chat,from,date:1800000000,message_id:id,...fields}})
const batch=[
  update(41,{document:{file_id:'doc',file_unique_id:'U'},caption:'probe-A',
    forward_origin:{type:'channel',date:1800000000,chat:{username:'example',id:-77},message_id:7},
    reply_to_message:{chat,date:1800000000,message_id:9,text:'quote'}}),
  update(42,{text:'probe-B'}),
]
globalThis.fetch=async (url,init)=>{
  const method=String(url).split('/').pop()
  const ok=result=>Response.json({ok:true,result})
  if(method==='getMe')return ok({id:7,is_bot:true,username:'proof_bot',first_name:'Fixture'})
  if(method==='getUpdates'){
    await Bun.sleep(40)
    const {offset}=JSON.parse(init.body)
    if(offset>41 && !existsSync(p('allow-offset'))){
      writeFileSync(p('held'),String(offset))
      return new Promise(()=>{})
    }
    if(offset>42) writeFileSync(p('acked'),'43')
    return ok(existsSync(p('acked')) ? [] : batch.filter(u=>u.update_id>=offset))
  }
  if(method==='getFile')return ok({file_path:'file.bin'})
  if(method==='file.bin'){
    appendFileSync(p('downloads'),'x')
    if(!existsSync(p('download')))return new Promise(()=>{})
    return new Response('attachment-bytes')
  }
  if(method==='sendChatAction')appendFileSync(p('typing'),'x')
  if(method==='sendMessage'||method==='editMessageText'){
    const args=JSON.parse(init.body)
    appendFileSync(p('outbound'),JSON.stringify(args)+'\n')
    return ok({message_id:args.message_id??123,chat,date:1,text:args.text,entities:args.entities})
  }
  return ok(true)
}
`)
let daemon: ReturnType<typeof Bun.spawn> | undefined
let bridge: ReturnType<typeof Bun.spawn> | undefined
const startCore = () => {
  daemon = Bun.spawn([bin, 'daemon'], { env, cwd: home, stdout: 'ignore', stderr: 'inherit' })
}
const start = (n: number) => {
  bridge = Bun.spawn([process.execPath, '--preload', path('preload.ts'), join(import.meta.dir, '../src/cli.ts'), 'run'], {
    cwd: owner.cwd, env: { ...env, CORE: bin, BEFORE: before ? '1' : '0', TELEGRAM_RUNTIME_IAP_BIN: path('shim'),
      TELEGRAM_RUNTIME_IAPEER_BIN: '/usr/bin/false', TELEGRAM_NOTICES: '0', TELEGRAM_APPROVAL: '0',
      TELEGRAM_ACTIVITY: '1', TELEGRAM_TYPING_POLL_MS: '80',
      TELEGRAM_TYPING_MIN_MS: '10000', TELEGRAM_ACTIVITY_POLL_MS: '25', TELEGRAM_ACTIVITY_EDIT_MS: '40', TELEGRAM_SUBMISSION: n === 1 ? '2' : '' },
    stdin: 'pipe', stdout: 'ignore', stderr: Bun.file(path('bridge' + n)),
  })
}
const kill = async () => { bridge?.kill('SIGKILL'); await bridge?.exited; bridge = undefined }
const store = new SubmissionStore(path('iap/state/lifecycle'))
const history = () => read('.codex/history.jsonl').trim().split('\n').filter(Boolean).map(s => JSON.parse(s).text)
let passed = false
try {
  startCore()
  await until('worker ready', () => store.ready())
  start(1)
  await until('attachment download', () => !!read('downloads'))
  assert(!read('held') && !read('acked'))
  await kill()
  const pause = store.pause()
  start(2)
  put('download', '1')
  await until('offset pending and CLI response dropped', () => !!read('held') && existsSync(path('dropped')))
  assert.equal(read('held'), '43')
  if (before) assert.equal(store.depth('agent'), 0)
  else assert.equal(JSON.parse(read('reply')).state, 'queued')
  assert.equal(history().length, 0)
  await kill()
  rmSync(path('iap/runtimes/telegram/inbox'), { recursive: true, force: true })
  daemon!.kill('SIGTERM')
  await daemon!.exited
  put('allow-offset', '1')
  start(3)
  await until('platform ACK', () => !!read('acked'))
  assert.equal(read('downloads'), 'xx')
  await kill()
  startCore()
  store.resume(pause.id ?? pause, pause.previous)
  await until('worker restored', () => store.ready())
  start(4)
  const db = new Database(path('iap/state/telegram/owner/submissions/queue.sqlite'), { readonly: true })
  const rows = () => db.query<{id:string;phase:string}, []>('SELECT id,phase FROM inputs ORDER BY seq').all()
  if (review) {
    await until('missing receipt then B', () => history().length >= 1, 40000)
    await until('review and released B', () => rows()[0]?.phase === 'review' &&
      rows()[1]?.phase === 'delivered' && !!db.query("SELECT 1 FROM inputs WHERE released=1 AND phase='delivered'").get())
    assert.deepEqual(read('agent/events').match(/paste\+CR:./g), ['paste+CR:A','paste+CR:B'])
    assert.deepEqual(history().map(t => t.match(/probe-[AB]/)?.[0]), ['probe-B'])
    assert.equal(rows()[0].id, read('id').trim())
    assert.equal(db.query('SELECT id FROM inputs WHERE released=0').all().length, 1)
    assert.equal(read('outbound').split('review: ' + rows()[0].id).length, 2)
    assert(read('typing') && read('outbound').includes('ACTION_B'))
    console.log('PASS: A review retained, one warning, B delivered and released, typing + activity')
  } else {
    await until('two actual native inputs', () => history().length >= 2)
    await until('native activity', () => read('outbound').includes('ACTION_B'))
    const stdin = bridge!.stdin as Bun.FileSink
    stdin.write('<iap from="agent" runtime="codex"><msg>Answer</msg></iap>\n')
    await stdin.flush()
    await until('footer for matching input', () => read('outbound').includes('48k/272k'))
    assert(read('outbound').includes('Answer\\n────────\\nCodex · sample-B · medium\\n48k/272k'))
    await until('receipts', () => rows().filter(r => r.phase === 'delivered').length === 2)
    await until('both released after lost release ACK', () => !!read('released') &&
      db.query('SELECT id FROM inputs WHERE released=1').all().length === 2)
    assert.equal(rows().length, 2)
    assert.equal(rows()[0].id, read('id').trim())
    assert.equal(read('cli').match(/^submit /gm)?.length, before ? 3 : 2)
    assert.deepEqual(history().map(t => t.match(/probe-[AB]/)?.[0]), ['probe-A', 'probe-B'])
    const first = history()[0]
    for (const fragment of ['quote','@example','from="owner"','runtime="telegram"','intelligence="natural"'])
      assert(first.includes(fragment), first)
    const file = first.match(/\/[^\s<>"]+\.bin/)?.[0]
    assert(file && file.startsWith(home + '/'), first)
    assert.equal(readFileSync(file, 'utf8'), 'attachment-bytes')
    assert(!/^send /m.test(read('cli')))
    assert(read('typing'))
    console.log(before ? 'before admission' : 'after admission', 'PASS: two native inputs A,B; attachment bytes, Reply, forward, owner identity, typing, activity and footer; offsets 41→43', rows())
  }
  db.close()
  passed = true
} finally {
  await kill()
  daemon?.kill('SIGTERM')
  await daemon?.exited
  store.close()
  const run = path('iap/state/supervisor')
  if (existsSync(join(run, 'codex-agent.pid'))) {
    await Bun.spawn([bin, 'supervisor', 'kill', 'codex-agent', '--run-dir', run], { cwd: home, env }).exited
    await Bun.sleep(500)
  }
  if (passed && !existsSync(join(run, 'codex-agent.pid'))) rmSync(home, { recursive: true, force: true })
  else console.log('inspect sandbox:', home)
}
