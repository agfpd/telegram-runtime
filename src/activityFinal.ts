import { createHmac, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Bot } from 'grammy'

// Only acknowledged status IDs and single-line metadata. No transcript, owner
// identifiers or bot credentials on disk. Bind both path and record to bot/chat.
export function activityFinal(root: string, bot: Bot, chat: string, timeout: number,
  classify: (e: unknown) => { tgCode?: number; retryAfter?: number; detail: string },
  log: (event: string) => void) {
  const sign = (data: string) => createHmac('sha256', bot.token).update(JSON.stringify(['activity', chat, data])).digest('hex')
  const dir = bot.token ? join(root, 'state', 'telegram', 'activity', sign('directory')) : ''
  const path = (id: number) => join(dir, id + '.json')
  async function save(id: number, text: string, temporary = false) {
    if (!dir) return
    const tmp = path(id) + '.' + randomUUID()
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 })
      await writeFile(tmp, JSON.stringify(temporary
        ? { remove: sign('remove:' + id) }
        : { text, mac: sign(id + ':' + text) }), { mode: 0o600 })
      await rename(tmp, path(id))
    } catch {
      await unlink(tmp).catch(() => {})
      log('journal.error')
    }
  }

  async function edit(id: number, text: string, attempt = 0): Promise<void> {
    try {
      await bot.api.editMessageText(chat, id, text, undefined, AbortSignal.timeout(timeout))
      log('collapsed')
    } catch (e) {
      const { tgCode, retryAfter, detail } = classify(e)
      if (tgCode === 400 && /message is not modified/i.test(detail)) {
        log('collapsed')
      } else if (tgCode === 400 && /message to edit not found|message can't be edited/i.test(detail)) {
        log('uneditable')
      } else {
        log('collapse.error')
        // Never tie up the watcher, repeat a send or retry an active frame.
        if (attempt < 3 && (!tgCode || tgCode === 429 || tgCode >= 500)) {
          const delay = Math.max(2 ** attempt, retryAfter ?? 0) * 1000 + 250
          setTimeout(() => void edit(id, text, attempt + 1), delay).unref()
        }
        return // still pending for restart
      }
    }
    if (dir) await unlink(path(id)).catch(() => log('journal.unlink.error'))
  }

  // Separate MAC domain: no ordinary collapse record authorizes deletion.
  async function remove(id: number, attempt = 0): Promise<void> {
    if (!Number.isSafeInteger(id) || id <= 0) return
    try {
      await bot.api.deleteMessage(chat, id, AbortSignal.timeout(timeout))
      log('temporary.deleted')
    } catch (e) {
      const { tgCode, retryAfter, detail } = classify(e)
      if (!(tgCode === 400 && /message to delete not found/i.test(detail))) {
        log('temporary.delete.error')
        if (attempt < 3 && (!tgCode || tgCode === 429 || tgCode >= 500)) {
          const delay = Math.max(2 ** attempt, retryAfter ?? 0) * 1000 + 250
          setTimeout(() => void remove(id, attempt + 1), delay).unref()
        }
        return
      }
    }
    if (dir) await unlink(path(id)).catch(() => log('journal.unlink.error'))
  }

  async function recover() {
    if (!dir) return
    const files = await readdir(dir).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') log('journal.read.error')
      return []
    })
    for (const file of files) {
      if (!/^[1-9]\d*\.json$/.test(file)) continue
      const id = parseInt(file, 10)
      try {
        const { text, mac, remove: proof } = JSON.parse(await readFile(path(id), 'utf8'))
        if (file === id + '.json' && proof === sign('remove:' + id)) {
          await remove(id)
          continue
        }
        if (typeof text !== 'string' || mac !== sign(id + ':' + text)) continue
        await edit(id, text)
      } catch { log('journal.read.error') }
    }
  }
  return { save, edit, recover, remove, saveTemporary: (id: number) => save(id, '', true) }
}
