// bun scripts/proof-queue-budget.ts — disposable root, real .20 storage,
// fake pinned v2 core, no real bot, peer, network, clock override or daemon.
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readdirSync, statSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { Database } from 'bun:sqlite'
import { Submissions } from '../src/submission.ts'
import { ExpiredSource, hostPages, lockBudget, MEDIA_MAX, MiB } from '../src/queueStorage.ts'

const root = mkdtempSync('/tmp/telegram-v2-')
const source = (id: number) => '7:42:' + id
const item = (id: number) => ({source:source(id), updateId:id, message:'m', target:'agent', bot:'bot'})
const hooks = { log() {}, watch() {}, warn() {} }
const storeId = '12345678-1111-2222-3333-444444444444'
const result = (v: any) => ({code:0,stdout:JSON.stringify(v)})
let high = 0, peak = 0
function footprint(dir: string): number {
  return readdirSync(dir).reduce((n,f) => {
    const path = join(dir,f), s = statSync(path)
    return n + (s.isDirectory() ? footprint(path) : s.size)
  },0)
}
const cmd = async (args: string[]) => {
  if (args[1] === '--protocol') return result({version:2,ready:true,storeId,maxAccepted:high})
  assert.equal(args.at(-1),storeId)
  const requestId = args[0] === 'submit' ? args[3] : args[1]
  if (args[0] === 'submit') assert.equal(+requestId.split(':')[1],++high)
  else assert(args.includes('--release'))
  peak = Math.max(peak,footprint(root))
  return result({requestId,state:'delivered'})
}
const open = async (dir:string, pages = 256) => (await Submissions.open(dir,'2',cmd,hooks,pages))!
try {
  const oldSource = Bun.spawnSync(['git','show','baf57ba2e9eb917cdbb13842e9f922d2d99361d7:src/submission.ts'])
  assert.equal(oldSource.exitCode,0)
  writeFileSync(join(root,'old.ts'),oldSource.stdout)
  const Old = (await import(join(root,'old.ts'))).Submissions
  const dir = join(root,'owner','submissions')
  const unlock = lockBudget(dir)
  assert.throws(()=>lockBudget(join(root,'another','submissions')),/already in use/)
  unlock()
  const old = await Old.open(dir,'1',async (a:string[])=>result(a[1]==='--protocol'
    ? {version:1,ready:true} : {requestId:a[3],state:'delivered'}),hooks)
  old.save(item(1))
  await assert.rejects(open(dir),/drain/)
  await old.tick()
  const q = await open(dir)
  assert(q.seen(source(1)))
  assert.throws(()=>old.save(item(2)))
  old.close()
  for (const mode of ['0','1','legacy-new-only']) await assert.rejects(Old.open(dir,mode,cmd,hooks))
  console.log('PASS refused live v1 work, migrated drained .20, fenced cached and fresh .20 writers including emergency mode')
  const db = new Database(join(dir,'queue.sqlite'),{readonly:true})
  const count = () => (db.query('SELECT count(*) AS n FROM inputs').get() as any).n
  const file = join(root,'data.bin')
  writeFileSync(file, Buffer.alloc(512*1024))
  for (let i=2; i<=6001; i++) {
    assert(await q.commit({...item(i), attachment:i%12 === 0 ? file : undefined}))
    await q.tick()
    await q.tick()
    if (i%500 === 0) assert(statSync(join(dir,'queue.sqlite')).size <= MiB)
  }
  assert(high===6000 && count()<6000 && peak<3*MiB)
  assert.throws(()=>q.seen(source(1)), ExpiredSource)
  assert(!q.save(item(6001)))
  assert.equal((db.query('PRAGMA integrity_check').get() as any).integrity_check,'ok')
  console.log('PASS 1 MiB main cap, 250 MiB cumulative attachments, accepted',high,'retained',count(),'peak sample (whole fixture)',peak,'main bytes',statSync(join(dir,'queue.sqlite')).size)
  q.close()
  db.close()
  const again = await open(dir)
  assert.throws(()=>again.save(item(1)), ExpiredSource)
  assert(again.seen(source(6001)))
  again.close()
  rmSync(file)
  // Kill the worker between durable uncertain and the first CLI reply,
  // while another bot owns the single download slot.
  high = 0
  const big = join(root,'second','submissions')
  const child = spawnSync(process.execPath, ['-e', `
    import {Submissions} from './src/submission.ts'
    import {writeFileSync} from 'node:fs'
    const q = await Submissions.open(${JSON.stringify(big)},'2',async a => {
      if (a[1] === '--protocol') return ${JSON.stringify(await cmd(['submission','--protocol']))}
      process.kill(process.pid,'SIGKILL')
    }, {log(){},warn(){},watch(){}})
    await q.stage(async () => {
      const attachment = q.ingest+'/file.bin'
      writeFileSync(attachment,Buffer.alloc(${MEDIA_MAX},7))
      q.save({...JSON.parse('${JSON.stringify(item(1))}'),attachment})
      await q.tick()
    })
  `], {stdio:'inherit'})
  assert.equal(child.signal,'SIGKILL')
  const killed = footprint(root)
  assert(killed >= 60*MiB && killed < 192*MiB)
  const recovered = (await Submissions.open(big,'2',async a => {
    if (a[1]==='--protocol') return cmd(a)
    assert.equal(a[0],'submission')
    return result({requestId:a[1],state:'delivered'})
  },hooks,hostPages(big)))!
  assert(recovered.seen(source(1)))
  await recovered.tick()
  await recovered.tick()
  assert(footprint(root)<killed-39*MiB)
  recovered.close()
  console.log('PASS SIGKILL, staged + dispatch + durable 20 MiB; host bytes',killed,'→',footprint(root),'status only')
} finally { rmSync(root,{recursive:true,force:true}) }
