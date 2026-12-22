// bun scripts/proof-activity-switch.ts [path-to-.17]
// Real CLI, two private bot routes, persisted profiles, isolated Bot API and IAP.
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, renameSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

// Optional second argument: local rollout. Replay just the native actions
// from the incident. No raw call, query, receipt or output in the report.
const source = process.argv[3]
const lines = source ? readFileSync(source, 'utf8').split('\n') : []
const extra = lines.filter(line => /T(05:50:39.555|08:36:47.777|08:56:27.137|09:58:57.948|09:59:20.018|10:27:40.268)Z/.test(line.slice(0,40)))
  .map(line => JSON.parse(line)).filter(r => r.payload?.type === 'item_completed')
const incident = lines
  .filter(line => line.startsWith('{"timestamp":"2026-12-22T10:19:') && line.slice(14,33) < '2026-12-22T10:19:31')
  .map(line => JSON.parse(line)).filter(r => r.payload?.type === 'custom_tool_call' ||
    r.payload?.type === 'custom_tool_call_output' || r.payload?.type === 'item_completed' &&
    r.payload.item?.id?.startsWith('exec-'))
const expected = incident.filter(r=>r.payload.item?.kind==='web.search').map(r=>r.payload.item.action.type)
const operator = incident.find(r=>r.payload.item?.tool==='send_to_peer')?.payload.item.arguments.personality
if (source) {
  assert.deepEqual(expected,['findInPage','search','findInPage'])
  assert(operator && incident.length === 10 && extra.length === 6)
  assert(/^[a-z][a-z0-9_-]{0,47}$/.test(operator))
}
const rollout = '.codex/sessions/' + (source ? basename(source) : 'rollout-demo.jsonl')
const home = mkdtempSync(join(tmpdir(), 'activity-switch-'))
const path = (s: string) => join(home, s)
function put(s: string, value: any, mode = 0o600) {
  mkdirSync(dirname(path(s)), { recursive: true })
  writeFileSync(path(s), typeof value === 'string' ? value : JSON.stringify(value), { mode })
}
function read(s: string) { try { return readFileSync(path(s), 'utf8') } catch { return '' } }
const owner = { personality: operator ?? 'human', intelligence: 'natural', cwd: path(operator ?? 'human'), default_runtime: 'telegram',
  runtimes: ['telegram'], interfaces: { telegram: { user_id: '42' } } }
const agents = ['alpha', 'beta'].map((personality, i) => {
  const bot_username = personality + '_bot'
  put('iap/runtimes/telegram/bots/' + bot_username + '/.env', 'TELEGRAM_BOT_TOKEN=' + (7+i) + ':fake\n')
  return { personality, cwd: path(personality), intelligence: 'artificial', default_runtime: 'codex',
    runtime:'codex', runtimes: ['codex'], interfaces: { telegram: { bot_username, activity: true } } }
})
for (const peer of [owner, ...agents]) put(peer.personality + '/.iapeer/peer-profile.json', peer)
put('iap/peers-profiles.json', { version: 2, peers: [owner, ...agents] })
put('iap-stub', '#!/bin/sh\ncat "$4" >> "$HOME/inputs"\necho "delivered to alpha (codex)"\n', 0o700)
put(rollout, JSON.stringify({type:'session_meta',payload:{
  cwd: agents[0].cwd, source:'cli',model_provider:'openai' }})+'\n')
put('fake.ts', String.raw`
import {readFileSync,existsSync,unlinkSync,appendFileSync} from 'node:fs'
const file = process.env.HOME+'/incoming'
let seq=0
globalThis.fetch=async (url,init)=>{
  const method=String(url).split('/').pop(), id=String(url).includes('bot7:')?7:8
  const ok=result=>Response.json({ok:true,result})
  if(method==='getMe')return ok({id,is_bot:true,username:id===7?'alpha_bot':'beta_bot',first_name:'Fixture'})
  if(method==='getUpdates'){
    await Bun.sleep(15)
    if(id!==7||!existsSync(file))return ok([])
    const update=JSON.parse(readFileSync(file,'utf8'))
    unlinkSync(file)
    return ok([update])
  }
  if(['sendMessage','editMessageText','sendChatAction','deleteMessage'].includes(method)){
    const body=JSON.parse(init.body)
    appendFileSync(process.env.HOME+'/log',JSON.stringify({id,method,...body})+'\n')
    return ok({...body,message_id:++seq})
  }
  return ok(true)
}
`)
const rows = () => read('log').trim().split('\n').filter(Boolean).map(s => JSON.parse(s))
async function until(check: () => boolean) {
  for (let n=0; n<250; n++) { if (check()) return; await Bun.sleep(20) }
  if (source) throw Error('fixture timeout')
  throw Error(read('stderr').slice(-1200)+read('log').slice(-600))
}
let seq = 0
function input(text: string) {
  const id = ++seq
  put('next', { update_id:id, message:{message_id:id, chat:{id:42,type:'private'},from:{id:42,is_bot:false,first_name:'Test'},date:1800000000,text} })
  renameSync(path('next'),path('incoming'))
}
async function run(base: string, on: boolean, before = false) {
  const p = Bun.spawn([process.execPath,'--preload',path('fake.ts'),resolve(base,'src/cli.ts'),'run'],{
    cwd: owner.cwd, env: {HOME:home, IAPEER_ROOT:path('iap'), PATH:'/usr/bin:/bin',
      TELEGRAM_APPROVAL:'0',TELEGRAM_NOTICES:'0',TELEGRAM_RUNTIME_IAP_BIN:path('iap-stub'),
      TELEGRAM_RUNTIME_IAPEER_BIN:'/usr/bin/false',TELEGRAM_TYPING_POLL_MS:'80',TELEGRAM_ACTIVITY_POLL_MS:'20',TELEGRAM_ACTIVITY_EDIT_MS:'40'},
    stdin:'pipe',stdout:'ignore',stderr:Bun.file(path('stderr')),
  })
  async function send(agent: string, signed: boolean) {
    const body = 'answer-'+ ++seq
    p.stdin.write('<iap from="'+agent+'" runtime="codex" intelligence="artificial"><msg>'+body+'</msg></iap>\n')
    await p.stdin.flush()
    const match = () => rows().find(r=>r.text?.startsWith(body))
    await until(()=>!!match())
    assert.equal(match().id,agent==='alpha'?7:8)
    assert.equal(match().text,body+(signed?'\n────────\nCodex':''))
  }
  async function control(cmd: string, expected: boolean) {
    const start = rows().length
    input(cmd)
    const result = () => rows().slice(start).find(r=>r.text?.includes('alpha'))
    await until(()=>!!result())
    if (!before) assert.equal(result().text,'alpha: Лента действий и подпись '+(expected?'включены':'выключены'))
  }
  try {
    await control(on?'/activity status':'/activity',on)
    await send('alpha',on||before)
    await send('beta',true)
    const start = rows().length
    input(on?'work-on':'work-off')
    const latest = () => rows().slice(start)
    await until(()=>latest().some(r=>r.action==='typing') && read('inputs').includes(on?'work-on':'work-off'))
    if (on) await until(()=>latest().some(r=>r.disable_notification))
    if (source) {
      // Compress independent historical samples into one test frame.
      const now = Date.now()
      appendFileSync(path(rollout), [...extra, ...incident].map(r => JSON.stringify({
        ...r, timestamp: new Date(now).toISOString(),
        payload: { ...r.payload, started_at_ms: now, completed_at_ms: now },
      }) + '\n').join(''))
      if (on) await until(()=>latest().some(r=>r.method==='editMessageText'))
    }
    // A delayed native failure should amend the same step, not append
    // another or create another message. Synthetic canaries, not a live call.
    if (source && base === '.') {
      const inject = (type: string, payload: object) => appendFileSync(path(rollout),
        JSON.stringify({type, timestamp:new Date().toISOString(), payload})+'\n')
      const edits = () => latest().filter(r=>r.method==='editMessageText')
      inject('response_item',{type:'function_call',call_id:'late',name:'js', namespace:'mcp__cua_repl',
        arguments:JSON.stringify({title:'Checking tabs',code:'PRIVATE'})})
      if (on) await until(()=>edits().length>=2)
      inject('event_msg',{type:'item_completed',thread_id:extra[0].payload.thread_id,turn_id:'fixture',
        item:{id:'late',type:'McpToolCall',server:'cua_repl',tool:'js',status:'failed',error:'PRIVATE'}})
      if (on) await until(()=>edits().length>=3)
    }
    await Bun.sleep(130)
    assert.equal(latest().some(r=>r.disable_notification),on)
    await send('alpha',on||before)
    if (source) {
      if (on) await until(()=>latest().some(r=>r.method==='deleteMessage'))
      const frames = latest().filter(r=>r.method==='editMessageText')
      const variant = base === '.'
      const labels = on ? [
        'CommandExecution: Shell exit 2', 'ImageView', variant ? 'FileChange: update' : 'FileChange',
        ...['openPage','other'].map(t => 'web.search' + (variant ? ': ' + t : '')),
        variant ? 'Ran sed · read' : 'Ran sed',
        ...expected.map(t => 'web.search' + (variant ? ': ' + t : '')),
      ].map(t => '▸ ' + t) : []
      assert(latest().every(r=>r.id===7 && String(r.chat_id)==='42'))
      assert.equal(latest().filter(r=>r.method==='sendMessage').length,on?2:1)
      assert.equal(latest().filter(r=>r.method==='deleteMessage').length,on?1:0)
      assert.equal(frames.length,on ? (variant ? 3 : 1) : 0)
      for (const [index,frame] of frames.entries()) {
        const suffix = index ? ['▸ Computer Use: Checking tabs'+(index===2?' · failed':'')] : []
        assert(frame.text.split('\n').slice(1).join('\n')===[...labels,...suffix].join('\n'))
        assert(frame.message_id===frames[0].message_id)
      }
      console.log(base==='.'?'candidate':'baseline',labels,'answer=1')
    }
    await control(on?'/activity off':'/activity on',!on)
    await send('alpha',!on||before)
    assert.equal(JSON.parse(read('alpha/.iapeer/peer-profile.json')).interfaces.telegram.activity,!on)
    assert(!read('inputs').includes('/activity'))
    console.log(before?'0.31.17':base==='.'?'candidate':'baseline','start',on,'typing=yes; stream',on,'signature',before||on,'toggle →',!on,'signature',before||!on,'beta=on')
  } finally { p.kill('SIGKILL'); await p.exited }
}
try {
  if (source) await run(process.argv[2],true)
  else if (process.argv[2]) await run(process.argv[2],true,true)
  else await run('.',true)
  await run('.',false)
  await run('.',true)
} finally { rmSync(home,{recursive:true,force:true}) }
