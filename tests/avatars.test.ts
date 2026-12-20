import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { syncAvatars } from '../src/avatars.ts'

let root: string, dir: string, path: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'avatars-'))
  dir = join(root, 'state/telegram-runtime/avatars')
  path = join(dir, 'first_bot.jpg')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const jpg = (n: number) => Buffer.from([255,216,255,n,255,217])
const credentials = new Map(['first_bot', 'other_bot', '../escape'].map(key => [key, { token: '1:fake' }]))
function run(photo: Buffer | null, key = 'first_bot', identity = key) {
  return syncAvatars(root, credentials, new Set([key]), async (url, init) => {
    const ok = (result: unknown) => Response.json({ ok: true, result })
    switch (url.split('/').pop()) {
      case 'getMe': return ok({ id: 1, is_bot: true, username: identity })
      case 'getUserProfilePhotos': {
        const query = JSON.parse(String(init?.body))
        if (query.limit !== 1 || query.user_id !== 1) throw Error('unexpected request')
        return ok(photo ? { total_count: 2, photos: [[{ width: 320, height: 320, file_id: 'a' }]] }
          : { total_count: 0, photos: [] })
      }
      case 'getFile': return ok({ file_path: 'photos/a.jpg' })
      case 'a.jpg': return new Response(new Uint8Array(photo!))
      default: throw Error('unexpected method')
    }
  })
}

test('replace, retain on failure without touching TTL, unlink on confirmed removal', async () => {
  expect((await run(null)).get('first_bot')).toBe('absent')
  expect(existsSync(path)).toBe(false)
  await run(jpg(1))
  expect(readFileSync(path)).toEqual(jpg(1))
  expect(lstatSync(dir).mode & 0o777).toBe(0o700)
  expect(lstatSync(path).mode & 0o777).toBe(0o600)
  await run(jpg(2))
  const stamp = lstatSync(path).mtimeMs
  for (const invalid of [Buffer.from('error'), Buffer.concat([jpg(3), Buffer.alloc(262144), jpg(3)])]) {
    expect((await run(invalid)).get('first_bot')).toBe('failed')
  }
  await run(null, 'first_bot', 'wrong_bot')
  expect(lstatSync(path).mtimeMs).toBe(stamp)
  expect(readFileSync(path)).toEqual(jpg(2))
  await run(null)
  expect(readdirSync(dir)).toEqual([])
})

test('rebind, unbind, unsafe key and symlink isolation', async () => {
  await run(null)
  const target = join(root, 'sentinel')
  writeFileSync(target, 'safe')
  symlinkSync(target, path)
  await run(jpg(1))
  expect(readFileSync(target, 'utf8')).toBe('safe')
  expect(lstatSync(path).isFile()).toBe(true)
  await run(jpg(2), 'other_bot')
  expect(readdirSync(dir)).toEqual(['other_bot.jpg'])
  expect((await run(jpg(3), '../escape')).size).toBe(0)
  expect(readdirSync(dir)).toEqual([])
  rmSync(dir, { recursive: true })
  symlinkSync(root, dir)
  await expect(run(jpg(1))).rejects.toThrow('unsafe cache')
})
