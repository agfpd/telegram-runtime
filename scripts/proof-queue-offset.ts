// bun scripts/proof-queue-offset.ts — real CLI, grammY, worker, SQLite.
// Substitute a small pager limit at the test process boundary only.
import assert from 'node:assert/strict'
import { dirname, join, resolve } from 'node:path'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { Database } from 'bun:sqlite'
import { Submissions } from '../src/submission.ts'

const home = mkdtempSync('/tmp/tg-offset-')
const path = (s:string) => join(home,s)
function put(name:string, data:unknown) {
  mkdirSync(dirname(path(name)),{recursive:true})
  writeFileSync(path(name),typeof data === 'string' ? data : JSON.stringify(data),{mode:0o700})
}
function read(s:string) { try { return readFileSync(path(s),'utf8') } catch { return '' } }
const owner = { personality:'owner',cwd:path('owner'),default_runtime:'telegram',runtime:'telegram',runtimes:['telegram'],
  intelligence:'natural',interfaces:{telegram:{user_id:'42'}} }
const agent = { personality:'agent',cwd:path('agent'),default_runtime:'codex',runtime:'codex',runtimes:['codex'],
  intelligence:'artificial',interfaces:{telegram:{bot_username:'proof_bot',activity:false}} }
put('owner/.iapeer/peer-profile.json',owner)
put('agent/.iapeer/peer-profile.json',agent)
put('iap/peers-profiles.json',{version:2,peers:[owner,agent]})
put('iap/runtimes/telegram/bots/proof_bot/.env','TELEGRAM_BOT_TOKEN=7:fake\n')
const dir = path('iap/state/telegram/owner/submissions')
const probe = JSON.stringify({version:2,ready:true,storeId:'11111111-2222-3333-4444-555555555555',maxAccepted:0})
const q = (await Submissions.open(dir,'2',async()=>({code:0,stdout:probe}),{log(){},warn(){},watch(){}},256))!
for(let i=1;i<=4;i++) q.save({source:'7:42:'+i,updateId:i,bot:'proof_bot',target:'agent',message:'protected-'+i})
q.close()
const db = new Database(join(dir,'queue.sqlite'))
db.exec('UPDATE boundary SET high=8')
db.close()
put('shim',`#!/bin/sh
if [ "$2" = --protocol ]; then echo '${probe}'; exit 0; fi
id=$2
if [ "$1" = submit ]; then
  id=$4
  if [ ! -f "$HOME/go" ]; then
    printf '{"requestId":"%s","state":"retryable","reason":"capacity"}' "$id"
    exit 5
  fi
  echo "$id" >> "$HOME/admitted"
fi
printf '{"requestId":"%s","state":"delivered"}' "$id"
`)
put('fake.ts', String.raw`
import {Submissions} from '${resolve('src/submission.ts')}'
import {appendFileSync,existsSync} from 'node:fs'
const original = Submissions.open.bind(Submissions)
Submissions.open = (...a)=>original(...a.slice(0,4),256)
const p = f => process.env.HOME+'/'+f
const log = (f,s) => appendFileSync(p(f),s+'\n')
const chat={id:42,type:'private'},from={id:42,is_bot:false,first_name:'Owner'}
const messages = [
  {message_id:11,text:'wait-for-room'},
  {message_id:1,text:'exact replay below fence'},
  {message_id:7,text:'expired or reordered'},
  {message_id:12,document:{file_id:'big',file_unique_id:'id',file_size:21*1024**2}},
  {message_id:13,text:'continued'},
]
globalThis.fetch = async(url,init)=>{
  const method = String(url).split('/').pop()
  const ok = result=>Response.json({ok:true,result})
  if(method==='getMe')return ok({id:7,is_bot:true,username:'proof_bot',first_name:'Test'})
  if(method==='getUpdates'){
    await Bun.sleep(20)
    const offset=JSON.parse(init.body).offset||1
    log('offset',offset)
    const i=Math.max(0,offset-101)
    if(!messages[i]) return ok([])
    return ok([{update_id:101+i,message:{chat,from,date:1800000000,...messages[i]}}])
  }
  if(method==='sendMessage'){
    const body=JSON.parse(init.body)
    log('alerts',body.text)
    if(body.text.includes('истекла')&&!existsSync(p('notify')))return Response.json({ok:false,error_code:400,description:'offline'},{status:400})
    return ok({message_id:99,chat,...body})
  }
  if(method==='getFile') log('unexpected','download')
  return ok(true)
}
`)
const child = Bun.spawn([process.execPath,'--preload',path('fake.ts'),resolve('src/cli.ts'),'run'],{
  cwd:owner.cwd,stdin:'pipe',stderr:Bun.file(path('stderr')),stdout:'ignore',
  env:{HOME:home,IAPEER_ROOT:path('iap'),PATH:'/usr/bin:/bin',TELEGRAM_SUBMISSION:'2',TELEGRAM_RUNTIME_IAP_BIN:path('shim'),
    TELEGRAM_RUNTIME_IAPEER_BIN:'/usr/bin/false',TELEGRAM_TYPING:'0',TELEGRAM_APPROVAL:'0',TELEGRAM_NOTICES:'0'},
})
async function until(fn:()=>boolean) {
  for(let i=0;i<500;i++) {if(fn())return;await Bun.sleep(20)}
  throw Error(read('stderr').slice(-1000)+' '+read('alerts').slice(-500))
}
try {
  await until(()=>read('alerts').includes('приостановлен'))
  assert(!read('offset').includes('102') && !read('admitted'))
  put('go','1')
  await until(()=>read('alerts').includes('истекла'))
  assert(read('offset').includes('103') && !read('offset').includes('104'))
  put('notify','1')
  await until(()=>read('offset').includes('106') && read('admitted').includes('v2:6:'))
  const ids = read('admitted').trim().split('\n')
  assert.equal(ids.length,6)
  assert.equal(new Set(ids).size,6)
  assert(!read('unexpected'))
  assert(read('alerts').includes('20 МиБ'))
  assert.equal(read('alerts').match(/истекла/g)?.length,2)
  console.log('PASS held before ACK → resumed; exact suppressed; expired 103 held on failed warning; oversized refused; offset 106, 6 distinct admissions')
} finally { child.kill('SIGKILL'); await child.exited; rmSync(home,{recursive:true,force:true}) }
