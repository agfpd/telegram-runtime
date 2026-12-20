// Read-only Bot API probe for one explicitly selected bot. No polling or writes
// under IAPEER_ROOT; keep the private temp directory for the web reader probe.
import { mkdtempSync, readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { syncAvatars } from '../src/avatars.ts'
import { BOT_USERNAME_RE } from '../src/constants.ts'

const key = process.argv[2]
if (!key || !BOT_USERNAME_RE.test(key) || key !== key.toLowerCase()) throw Error('expected normalized bot username')
const root = process.env.IAPEER_ROOT || join(homedir(), '.iapeer')
const env = readFileSync(join(root, 'runtimes/telegram/bots', key, '.env'), 'utf8')
const token = /^TELEGRAM_BOT_TOKEN=(.+)$/m.exec(env)?.[1]?.trim()
if (!token) throw Error('missing token')
const dest = mkdtempSync(join(tmpdir(), 'tg-avatar-'))
const results = await syncAvatars(dest, new Map([[key, { token }]]), new Set([key]),
  (url, init) => fetch(url, { ...init, proxy: process.env.TELEGRAM_RUNTIME_PROXY || process.env.HTTPS_PROXY || process.env.HTTP_PROXY }))
console.log(dest, results.get(key))
if (results.get(key) === 'failed') process.exitCode = 1
