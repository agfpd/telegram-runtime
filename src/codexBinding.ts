// Read-only subset of iapeer docs/30 (binding.ts, selection.ts, codexParentMeta).
// The supervisor selects the root. Neither cwd nor a codex-tui header proves
// which thread was selected; the same owner can have multiple open rollouts.
import { execFile } from 'node:child_process'
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync, type Stats } from 'node:fs'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, sep } from 'node:path'
import { promisify } from 'node:util'
import { readTranscriptHeader } from './activityWindow.ts'
import { NAME_RE } from './constants.ts'

type Target = { personality: string; cwd: string }
type Grant = {
  identity: string; peer: string; generation: string; epoch: string; threadId: string
  path: string; cwd: string; fileKey: string; startedAt: number; from: number; observedTo: number
  hostToken: string; ownerPid: number; ownerToken: string; tuiPid: number; tuiToken: string
  to?: number; endedAt?: number
}

const uuid = (s: unknown) => typeof s === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s)
const offset = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0
const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
const run = promisify(execFile)

function record(path: string, max: number) {
  let fd
  try { fd = openSync(path, flags) } catch (e: any) {
    if (e.code === 'ENOENT') return undefined
    throw e
  }
  try {
    const st = fstatSync(fd)
    if (!st.isFile() || st.nlink !== 1 || st.size > max || st.uid !== process.getuid?.() || (st.mode & 0o022))
      throw Error('Invalid supervisor file')
    return readFileSync(fd, 'utf8')
  } finally { closeSync(fd) }
}

// undefined is the only legacy case. null means the selection is unavailable,
// not permission to scan the cwd or use a previously matched watcher.
export function codexSelection(root: string, peer: string): Grant | null | undefined {
  if (!NAME_RE.test(peer)) return null
  const dir = join(root, 'state', 'supervisor')
  const identity = 'codex-' + peer
  try {
    const raw = record(join(dir, identity + '.serve.json'), 256 * 1024)
    const spec = raw === undefined ? undefined : JSON.parse(raw)
    const ledger = record(join(dir, 'dialog', identity, 'bindings.json'), 4 * 1024 * 1024)
    if (raw === undefined && ledger === undefined) return undefined
    if (spec?.env?.PEER_IDENTITY !== identity || spec.env.PEER_RUNTIME !== 'codex') return null
    if (spec.env.IAPEER_CODEX_DIALOG !== '1') {
      // A missing index on a remote launch is not evidence of a legacy CLI.
      return ledger === undefined && Array.isArray(spec.argv) && spec.argv.length &&
        !spec.argv.some((arg: string) => arg === '--remote' || arg.startsWith('--remote=')) ? undefined : null
    }
    if (!ledger) return null
    const index = JSON.parse(ledger)
    if (index.version !== 1 || index.identity !== identity || !uuid(index.generation) || index.blocked ||
        !uuid(index.active) || !Array.isArray(index.intervals)) return null
    const intervals: Grant[] = index.intervals
    const last = intervals.at(-1)
    if (!last?.fileKey || last.epoch !== index.active || last.generation !== index.generation ||
        last.hostToken !== 'host:' + record(join(dir, identity + '.pid'), 1024)?.trim()) return null
    const epochs = new Set<string>()
    const ends = new Map<string, number>()
    for (const b of intervals) {
      if (b.identity !== identity || b.peer !== peer || !uuid(b.generation) || !uuid(b.epoch) || epochs.has(b.epoch) ||
          !uuid(b.threadId) || !isAbsolute(b.path) || !isAbsolute(b.cwd) || !offset(b.startedAt) ||
          !offset(b.from) || !offset(b.observedTo) || b.observedTo < b.from ||
          !/^host:[1-9]\d* .+/.test(b.hostToken) || !offset(b.ownerPid) || !offset(b.tuiPid) ||
          !b.ownerToken || !b.tuiToken || (b === last ? b.to != null || b.endedAt != null :
            b.to !== b.observedTo || !offset(b.endedAt))) return null
      epochs.add(b.epoch)
      if (b.fileKey !== undefined) {
        if (typeof b.fileKey !== 'string' || !/^\d+:\d+$/.test(b.fileKey) || b.from < (ends.get(b.fileKey) ?? 0)) return null
        ends.set(b.fileKey, b.observedTo)
      }
    }
    return last
  } catch { return null }
}

async function live(b: Grant) {
  const host = b.hostToken.slice('host:'.length)
  const pids = [Number(host.split(' ')[0]), b.ownerPid, b.tuiPid]
  if (new Set(pids).size !== 3 || !pids.every(pid => offset(pid) && pid > 0)) return false
  // One bounded, non-blocking lookup. PID alone can be reused after a crash.
  const { stdout } = await run('/bin/ps', ['-p', pids.join(','), '-o', 'pid=,lstart='],
    { env: { LC_ALL: 'C' }, timeout: 500 })
  const rows = new Set(stdout.split('\n').map(line => line.trim().replace(/^(\d+)\s+/, '$1 ')))
  return rows.has(host) && rows.has(b.ownerPid + ' ' + b.ownerToken) && rows.has(b.tuiPid + ' ' + b.tuiToken)
}

function sameFile(st: Stats, b: Grant) {
  return st.isFile() && st.nlink === 1 && st.dev + ':' + st.ino === b.fileKey && st.size >= b.observedTo
}

function parent(header: any, b: Grant, cwd: string) {
  const p = header?.payload
  if (header?.type !== 'session_meta' || header.isSidechain || p?.isSidechain || p?.id !== b.threadId ||
      (p.session_id != null && p.session_id !== p.id) || p.model_provider !== 'openai' ||
      p.parent_thread_id != null || p.forked_from_id != null || p.forked_from_thread_id != null ||
      (p.agent_path != null && p.agent_path !== '/root') || (p.thread_source != null && p.thread_source !== 'user') ||
      typeof p.cwd !== 'string' || !isAbsolute(p.cwd) || realpathSync(p.cwd) !== cwd) return false
  const prompt = p.base_instructions?.text
  if (typeof prompt === 'string' && prompt.startsWith('---\npersonality: ') &&
      !prompt.startsWith('---\npersonality: ' + JSON.stringify(b.peer) + '\n')) return false
  // A remote resume of an embedded TUI retains the original CLI header.
  return p.source === 'cli' || (p.source === 'vscode' && p.session_id === b.threadId &&
    p.originator === 'codex-tui' && p.thread_source === 'user')
}

function stillSelected(b: Grant, next: Grant | null | undefined) {
  return next && next.generation === b.generation && next.epoch === b.epoch && next.threadId === b.threadId &&
    next.path === b.path && next.cwd === b.cwd && next.fileKey === b.fileKey && next.from === b.from &&
    next.startedAt === b.startedAt && next.observedTo >= b.observedTo && next.hostToken === b.hostToken &&
    next.ownerPid === b.ownerPid && next.ownerToken === b.ownerToken &&
    next.tuiPid === b.tuiPid && next.tuiToken === b.tuiToken
}

export async function readSelectedCodex<T>(root: string, target: Target, b: Grant, sent: number,
  read: (fd: number, from: number, end: number) => T): Promise<T | null> {
  try {
    if (b.peer !== target.personality || !(b.startedAt <= sent) || b.from === b.observedTo ||
        !basename(b.path).startsWith('rollout-') || !b.path.endsWith(b.threadId + '.jsonl')) return null
    const sessions = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'sessions')
    const cwd = realpathSync(target.cwd)
    if (realpathSync(b.cwd) !== cwd || !await live(b) ||
        !realpathSync(b.path).startsWith(realpathSync(sessions) + sep)) return null
    const fd = openSync(b.path, flags)
    try {
      if (!sameFile(fstatSync(fd), b) || !parent(readTranscriptHeader(fd, b.observedTo), b, cwd)) return null
      const result = read(fd, b.from, b.observedTo)
      const next = codexSelection(root, target.personality)
      return stillSelected(b, next) && sameFile(lstatSync(b.path), b) ? result : null
    } finally { closeSync(fd) }
  } catch { return null }
}
