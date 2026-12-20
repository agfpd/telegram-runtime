import { Api } from 'grammy'
import { randomUUID } from 'node:crypto'
import { chmod, lstat, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { BOT_USERNAME_RE } from './constants.ts'

const MAX = 256 * 1024
const INTERVAL = 15 * 60_000
type Fetch = (url: string, init?: RequestInit) => Promise<Response>
type Credentials = ReadonlyMap<string, { token: string }>
type Outcome = 'updated' | 'absent' | 'failed'

// Never forward exception text: Telegram URLs contain the credential.
async function download(key: string, token: string, request: Fetch): Promise<Buffer | null> {
  const signal = AbortSignal.timeout(15_000)
  const api = new Api(token, {
    fetch: ((url: string, init: RequestInit) =>
      request(url, { ...init, redirect: 'error' })) as typeof fetch,
  })
  const me = await api.getMe(signal)
  if (me.username?.toLowerCase() !== key || !me.is_bot || !Number.isSafeInteger(me.id)) {
    throw Error('unexpected identity')
  }
  const result = await api.getUserProfilePhotos(me.id, { limit: 1 }, signal)
  if (result.total_count === 0 && result.photos.length === 0) return null
  // Only the current photo, not a smaller variant of a previous photo.
  const size = result.photos[0]?.filter(s => s.width <= 640 && s.height <= 640 &&
    (s.file_size ?? 0) <= MAX).sort((a, b) => b.width - a.width)[0]
  if (!size?.file_id || !(result.total_count > 0)) throw Error('missing photo size')
  const file = await api.getFile(size.file_id, signal)
  if (!file.file_path || !/^[\w-]+(?:\/[\w-]+)*\.jpe?g$/i.test(file.file_path) ||
      (file.file_size ?? 0) > MAX) throw Error('invalid file')
  const res = await request('https://api.telegram.org/file/bot' + token + '/' + file.file_path,
    { signal, redirect: 'error' })
  if (!res.ok || !res.body) throw Error('download failed')
  const reader = res.body.getReader()
  const parts: Uint8Array[] = []
  let bytes = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    bytes += value.byteLength
    if (bytes > MAX) {
      await reader.cancel()
      throw Error('oversized')
    }
    parts.push(value)
  }
  const jpg = Buffer.concat(parts)
  if (jpg.length < 5 || jpg.readUIntBE(0, 3) !== 0xffd8ff ||
      jpg.readUInt16BE(jpg.length - 2) !== 0xffd9) throw Error('not JPEG')
  return jpg
}

async function cacheDir(root: string) {
  let path = root
  for (const part of ['state', 'telegram-runtime', 'avatars']) {
    path = join(path, part)
    try { await mkdir(path, { mode: 0o700 }) }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e }
    if (!(await lstat(path)).isDirectory()) throw Error('unsafe cache directory')
  }
  await chmod(path, 0o700)
  return path
}

async function publish(path: string, photo: Buffer | null): Promise<Outcome> {
  if (!photo) {
    await rm(path, { force: true })
    return 'absent'
  }
  const tmp = path + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(tmp, photo, { flag: 'wx', mode: 0o600 })
    await rename(tmp, path)
    return 'updated'
  } finally {
    await rm(tmp, { force: true })
  }
}

// Cache keys are bot usernames, not personalities: a rebind takes effect on
// the reader immediately, even during a stalled fetch or a producer outage.
export async function syncAvatars(root: string, credentials: Credentials,
  bound: ReadonlySet<string>, request: Fetch): Promise<Map<string, Outcome>> {
  const dir = await cacheDir(root)
  const results = new Map<string, Outcome>()
  for (const name of await readdir(dir)) {
    const key = name.slice(0, -4)
    if (name.endsWith('.jpg') && BOT_USERNAME_RE.test(key) &&
        (!bound.has(key) || !credentials.has(key))) {
      try { await rm(join(dir, name), { force: true }) }
      catch { results.set(key, 'failed') }
    }
  }
  for (const [key, credential] of credentials) {
    if (!bound.has(key) || !BOT_USERNAME_RE.test(key) || key !== key.toLowerCase()) continue
    try {
      const photo = await download(key, credential.token, request)
      results.set(key, await publish(join(dir, key + '.jpg'), photo))
    } catch {
      results.set(key, 'failed') // preserve last good mtime; reader expires at 24h
    }
  }
  return results
}

export function startAvatars(root: string, credentials: Credentials,
  bindings: () => ReadonlySet<string>, request: Fetch) {
  let busy = false
  async function tick() {
    if (busy) return
    busy = true
    try {
      const results = await syncAvatars(root, credentials, bindings(), request)
      const failed = [...results.values()].filter(v => v === 'failed').length
      if (failed) console.error('telegram-runtime: avatar sync failures:', failed)
    } catch {
      console.error('telegram-runtime: avatar sync unavailable')
    } finally { busy = false }
  }
  const initial = setTimeout(tick, 0)
  const timer = setInterval(tick, INTERVAL)
  initial.unref()
  timer.unref()
  return () => { clearTimeout(initial); clearInterval(timer) }
}
