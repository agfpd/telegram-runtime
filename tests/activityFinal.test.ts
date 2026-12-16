import { test, expect } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { activityFinal } from '../src/activityFinal.ts'

test('restart edits only acknowledged statuses for this bot/chat, never sends or restores steps', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tg-journal-'))
  const edits: unknown[] = []
  let fail = true
  const journal = (token = 'fake', chat = '1') => activityFinal(root, {
    token, api: { async editMessageText(c: string, id: number, text: string) {
      edits.push([c, id, text])
      if (fail) throw Error()
    } },
  } as any, chat, 1000, () => ({ tgCode: 403, detail: '' }), () => {})
  try {
    await journal().save(1, 'Codex · Interrupted')
    const summary = 'OpenCode · 33s · 47,967 tokens'
    await journal().save(2, summary)
    await journal().edit(2, summary)
    fail = false
    await journal('other').recover()
    await journal('fake', '2').recover()
    expect(edits.length).toBe(1)
    await journal().recover()
    await journal().recover()
    expect(edits.length).toBe(3)
    expect(edits.slice(1)).toContainEqual(['1', 1, 'Codex · Interrupted'])
    expect(edits.slice(1)).toContainEqual(['1', 2, summary])
  } finally { rmSync(root, { recursive: true, force: true }) }
})
