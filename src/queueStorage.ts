import { Database } from 'bun:sqlite'
import { chmodSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export const MiB = 1024 * 1024
export const MEDIA_MAX = 20 * MiB
export const DB_PAGES = 48 * 256
export class Oversized extends Error {}
export class Capacity extends Error {}
export class ExpiredSource extends Error {}

export function sourceKey(source: string) {
  const m = /^(\d{1,16}:-?\d{1,16}):([1-9]\d{0,15})$/.exec(source)
  if (!m || !Number.isSafeInteger(Number(m[2]))) throw new Error('invalid Telegram source')
  return { scope: m[1], messageId: Number(m[2]) }
}

// Keep the global budget lock separate from the owner DB. This transaction
// takes only an OS lock on an empty file: no temporary lock names to leak
// on SIGKILL. Held from preflight until process exit.
export function lockBudget(dir: string) {
  const root = dirname(dirname(dir))
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const lock = new Database(join(root, 'submission.lock'), { create: true, readwrite: true })
  try { lock.exec('BEGIN EXCLUSIVE') }
  catch { lock.close(); throw Error('Telegram submission host budget already in use') }
  return () => lock.close()
}

// The runtime holds the complete global bot lock set before this scan.
// Dormant queues count at their actual logical size. No symlink traversal.
function bytes(path: string): number {
  let size = 0
  for (const item of readdirSync(path, { withFileTypes: true })) {
    const p = join(path, item.name)
    if (item.isDirectory()) size += bytes(p)
    else if (item.isFile()) size += statSync(p).size
    else throw Error('unsafe submission directory entry')
  }
  return size
}

export function hostPages(dir: string) {
  const root = dirname(dirname(dir))
  let other = 0
  if (statSync(root, { throwIfNoEntry: false })) {
    for (const owner of readdirSync(root, { withFileTypes: true })) {
      if (!owner.isDirectory()) continue
      const p = join(root, owner.name, 'submissions')
      if (resolve(p) !== resolve(dir) && statSync(p, { throwIfNoEntry: false })) other += bytes(p)
    }
  }
  // 21 MiB each for ingest and CLI, plus 6 MiB for journal headers,
  // page numbers/checksums and safety margin. Never raise the 48 MiB cap (main + rollback + statement).
  const pages = DB_PAGES - Math.ceil(other / 12288)
  if (pages < 32 * 256) throw Error('Telegram submission host budget exhausted by other owners')
  return pages
}

export const terminal = "'delivered','cancelled','rejected'"
export const purgeable = "phase IN ('delivered','cancelled') AND released=1"

// Database plus a single rollback journal. No WAL, disk temp sort,
// statement-journal file or mid-transaction pager spill/repeated headers.
export function openStorage(dir: string, pages: number, migrate: boolean, storeId: string, max: number) {
  if (!Number.isInteger(pages) || pages < 256 || pages > DB_PAGES) throw Error('invalid page limit')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const path = join(dir, 'queue.sqlite')
  for (const item of readdirSync(dir)) {
    if (!['queue.sqlite', 'queue.sqlite-journal', 'scratch', 'ingest', 'dispatch'].includes(item))
      throw Error('unexpected submission storage; inspect offline')
  }
  if (bytes(dir) > 3 * pages * 4096 + 46 * MiB ||
      (statSync(path, { throwIfNoEntry: false })?.size ?? 0) > pages * 4096)
    throw Error('existing Telegram queue exceeds budget; offline reconciliation required')
  if ((statSync(path + '-journal', { throwIfNoEntry: false })?.size ?? 0) > pages * 4096 + 2 * MiB)
    throw Error('oversize rollback journal; inspect offline')
  const db = new Database(path, { create: true, readwrite: true })
  try {
    chmodSync(path, 0o600)
    db.exec('PRAGMA busy_timeout=2000; PRAGMA temp_store=MEMORY; PRAGMA cache_spill=OFF; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON')
    const pragma = (s: string) => Object.values(db.query('PRAGMA ' + s).get() as object)[0]
    if (pragma('page_size') !== 4096 || pragma('journal_mode') !== 'delete' ||
        pragma('max_page_count=' + pages) !== pages || pragma('cache_spill') !== 0 || pragma('temp_store') !== 2)
      throw Error('incompatible SQLite layout; inspect offline')
    const version = pragma('user_version')
    if (version !== 2 && (!migrate || (version !== 0 && version !== 1) || max !== 0))
      throw Error('submission migration requires explicit mode 2, drained v1 and fresh core sequence')
    const dispatch = join(dir, 'dispatch')
    if (statSync(dispatch, { throwIfNoEntry: false }) && bytes(dispatch) > 21 * MiB) throw Error('oversize dispatch')
    if (version !== 2) db.transaction(() => {
      if (version === 0) db.exec(`CREATE TABLE IF NOT EXISTS inputs (
        seq INTEGER PRIMARY KEY, source TEXT UNIQUE NOT NULL, updateId INTEGER NOT NULL,
        id TEXT UNIQUE NOT NULL, bot TEXT NOT NULL, target TEXT NOT NULL, phase TEXT NOT NULL,
        message TEXT, name TEXT, data BLOB, due INTEGER DEFAULT 0, failures INTEGER DEFAULT 0)`)
      if (db.query(`SELECT 1 FROM inputs WHERE phase NOT IN (${terminal},'legacy','conflict') LIMIT 1`).get())
        throw Error('drain v1 before migration')
      // .20 unconditionally creates pending ON inputs, even in emergency
      // mode. A view makes that fail before a poll or legacy send.
      db.exec(`DROP INDEX IF EXISTS pending;
        ALTER TABLE inputs RENAME TO jobs;
        ALTER TABLE jobs ADD COLUMN serial INTEGER;
        ALTER TABLE jobs ADD COLUMN completed INTEGER;
        ALTER TABLE jobs ADD COLUMN released INTEGER NOT NULL DEFAULT 1;
        CREATE VIEW inputs AS SELECT seq,source,updateId,
          CASE WHEN serial IS NULL THEN id ELSE 'v2:'||serial||':'||id END AS id,
          bot,target,phase,due,failures,released FROM jobs;
        CREATE TABLE payload(seq INTEGER PRIMARY KEY,message TEXT NOT NULL,name TEXT,data BLOB);
        CREATE TABLE boundary(scope TEXT PRIMARY KEY, high INTEGER NOT NULL) WITHOUT ROWID;
        CREATE TABLE control(store TEXT NOT NULL, issued INTEGER NOT NULL, accepted INTEGER NOT NULL, blocked TEXT, clock INTEGER NOT NULL);
        CREATE INDEX outstanding ON jobs(seq) WHERE released=0;
        CREATE INDEX victims ON jobs(completed,seq) WHERE ${purgeable};
        PRAGMA user_version=2`)
      db.query('INSERT INTO control VALUES (?,0,0,NULL,0)').run(storeId)
      if ((pragma('page_count') as number) - (pragma('freelist_count') as number) > pages - 64)
        throw Error('insufficient migration reserve; reconcile offline')
    }).immediate()
    const state = db.query<{store:string;issued:number;accepted:number;blocked:string|null},[]>('SELECT * FROM control').get()
    if (!state || state.blocked || storeId !== state.store || max < state.accepted || max > state.issued ||
        state.issued - state.accepted > 1 || (state.issued !== state.accepted &&
          !db.query('SELECT 1 FROM jobs WHERE serial=? AND released=0').get(state.issued)))
      throw Error('blocked Telegram submission store or sequence mismatch; reconcile offline')
    for (const name of ['scratch', 'ingest']) rmSync(join(dir, name), { recursive: true, force: true })
    // Delivery commit may have won a race with SIGKILL before cleanup.
    // Never remove the immutable files of an ambiguous CLI attempt.
    if (state.issued === state.accepted) rmSync(dispatch, { recursive: true, force: true })
    return db
  } catch (err) {
    db.close()
    throw err
  }
}
