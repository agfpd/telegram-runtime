// bun scripts/proof-queue-update.ts /path/to/iapeer-repo
// Actual .183 update-runtime command and running .20 router. Fake npm
// registry and Bot API; no host services. Both baselines from git.
import assert from 'node:assert/strict'
import { dirname, join, resolve } from 'node:path'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { Database } from 'bun:sqlite'

const root = mkdtempSync('/tmp/tg-update-')
const path = (s:string) => join(root,s)
const put = (s:string, data:unknown) => {
  mkdirSync(dirname(path(s)), {recursive:true})
  writeFileSync(path(s), typeof data === 'string' ? data : JSON.stringify(data), {mode:0o700})
}
const read = (s:string) => { try {return readFileSync(path(s),'utf8')}catch{return ''} }
function archive(repo:string, ref:string, dest:string) {
  mkdirSync(path(dest))
  const tar = spawnSync('git',['archive',ref,'src','package.json','bin'],{cwd:repo,maxBuffer:100*1024**2})
  assert.equal(tar.status,0,tar.stderr.toString())
  assert.equal(spawnSync('tar',['xf','-'],{input:tar.stdout,cwd:path(dest)}).status,0)
  symlinkSync(join(repo,'node_modules'),path(dest+'/node_modules'))
}
const env = {HOME:root,PATH:path('bin')+':'+dirname(process.execPath)+':/usr/bin:/bin',
  IAPEER_ROOT:path('iap'),IAPEER_BIN_DIR:path('bin'),IAPEER_TEST_SANDBOX:'1',IAPEER_LAUNCHAGENTS_DIR:path('launch'),
  IAPEER_SOCK_DIR:path('sock'),IAPEER_DAEMON_SOCKET:path('socket'),TELEGRAM_SUBMISSION:'1',
  TELEGRAM_APPROVAL:'0',TELEGRAM_NOTICES:'0',TELEGRAM_RUNTIME_IAPEER_BIN:'/usr/bin/false'}
let proc:ReturnType<typeof Bun.spawn>|undefined
try {
  archive(resolve(process.argv[2]),'fffab83056be13ea7cc114b87cf9a1ee69516cb4','core')
  archive(process.cwd(),'baf57ba2e9eb917cdbb13842e9f922d2d99361d7','old')
  symlinkSync(resolve('vendor'),path('old/vendor'))
  mkdirSync(path('bin'))
  symlinkSync(path('core/bin/iapeer'),path('bin/iapeer'))
  put('bin/npm','#!/bin/sh\necho 0.31.21\n')
  put('bin/npx','#!/bin/sh\nexec bun "'+resolve('src/cli.ts')+'" self-install\n')
  put('bin/telegram-runtime','#!/bin/sh\nexec bun --preload "$HOME/fake.ts" "$HOME/old/src/cli.ts" "$@"\n')
  put('iap/runtimes/telegram/runtime.json',{runtime:'telegram',version:'0.31.20'})
  const owner = {personality:'human',intelligence:'natural',runtime:'telegram',default_runtime:'telegram',
    runtimes:['telegram'],cwd:path('human'),interfaces:{telegram:{user_id:'42'}}}
  const peer = {personality:'agent',intelligence:'artificial',runtime:'codex',runtimes:['codex'],
    cwd:path('agent'),interfaces:{telegram:{bot_username:'proof_bot'}}}
  put('human/.iapeer/peer-profile.json',owner)
  put('iap/peers-profiles.json',{version:2,peers:[owner,peer]})
  put('iap/runtimes/telegram/bots/proof_bot/.env','TELEGRAM_BOT_TOKEN=7:fake\n')
  const dbPath = path('iap/state/telegram/human/submissions/queue.sqlite')
  mkdirSync(dirname(dbPath),{recursive:true})
  const db = new Database(dbPath,{create:true})
  db.exec('PRAGMA user_version=1')
  db.close()
  put('fake.ts',String.raw`
import {appendFileSync} from 'node:fs'
globalThis.fetch=async(url,init)=>{
  const method=String(url).split('/').pop()
  const ok=result=>Response.json({ok:true,result})
  if(method==='getMe')return ok({id:7,is_bot:true,username:'proof_bot',first_name:'Test'})
  if(method==='getUpdates'){
    appendFileSync(process.env.HOME+'/poll','x')
    await Bun.sleep(50)
    return ok([])
  }
  if(method==='sendMessage'){
    const body=JSON.parse(init.body)
    appendFileSync(process.env.HOME+'/out',process.pid+':'+body.text+'\n')
    return ok({...body,message_id:1})
  }
  return ok(true)
}
`)
  const before = [read('bin/telegram-runtime'),read('iap/runtimes/telegram/runtime.json')]
  const router = proc = Bun.spawn([path('bin/telegram-runtime'),'run'],{env,cwd:owner.cwd,stdin:'pipe',stdout:'ignore',stderr:Bun.file(path('log'))})
  async function check(label:string) {
    const n = read('poll').length
    router.stdin.write('<iap from="agent" runtime="codex"><msg>'+label+'</msg></iap>\n')
    await router.stdin.flush()
    for(let i=0;i<200;i++) {
      if(read('poll').length>n && read('out').includes(router.pid+':'+label))return
      await Bun.sleep(25)
    }
    throw Error(read('log').slice(-900))
  }
  await check('before')
  const run = spawnSync(path('bin/iapeer'),['update-runtime','telegram'],{env,cwd:root,encoding:'utf8'})
  assert.equal(run.status,1,run.stdout+run.stderr)
  assert.match(run.stdout,/install-failed.*offline v2 upgrade/)
  assert.deepEqual([read('bin/telegram-runtime'),read('iap/runtimes/telegram/runtime.json')],before)
  await check('after')
  assert.equal(router.exitCode,null)
  console.log(run.stdout.trim(),'PASS .20 same PID',router.pid,'still polling + sending')
} finally {
  if(proc) {proc.kill('SIGKILL');await proc.exited}
  rmSync(root,{recursive:true,force:true})
}
