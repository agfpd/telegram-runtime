import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, statSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ActivityWindow, transcriptHeader } from '../src/activityWindow.ts'
import { createLineTail } from '../src/cli.ts'

test('snapshot fences the old inode exactly, even with a large first new batch', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tg-window-'))
  try {
    const file = join(dir, 'session.jsonl')
    const window = new ActivityWindow(500)
    const head = { timestamp: 100, payload: { cwd: '/work', padding: 'я'.repeat(70_000) } }
    writeFileSync(file, JSON.stringify(head) + '\n' + 'old\n'.repeat(800_000))
    window.remember(file, statSync(file))
    appendFileSync(file, 'early\n' + 'z'.repeat(3 * 1024 * 1024) + '\nlate\npart')
    expect(transcriptHeader(file)).toEqual(head)
    const open = () => createLineTail(file, false, (end, ino) => window.offset(file, ino, end), window)!
    const lines = open().poll()
    expect(lines.length).toBe(4)
    expect(lines[0]).toBe('early')
    expect(lines[2]).toBe('late')
    const again = open()
    appendFileSync(file, 'ial\n')
    expect(again.poll()).toEqual(['partial', ''])
    const st = statSync(file)
    expect(window.offset(file, st.ino + 1, st.size)).toBeGreaterThan(st.size - 2 * 1024 * 1024)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('reject stale timestamps and old completions even after the file is touched', () => {
  const w = new ActivityWindow(2000)
  expect(w.current('codex', 'x', { timestamp: 1999 })).toBe(false)
  expect(w.current('claude', 'x', { timestamp: 'invalid' })).toBe(false)
  expect(w.current('claude', 'x', { timestamp: new Date(2000).toISOString() })).toBe(true)
  expect(w.current('opencode', 'x', { time: 2100, properties: { part: { state: { time: { start: 10 } } } } })).toBe(false)
  const codex = (payload: any) => w.current('codex', 'x', { timestamp: 2100, type: 'event_msg', payload })
  expect(codex({ started_at_ms: 1999 })).toBe(false)
  expect(codex({ internal_chat_message_metadata_passthrough: { create_time: 1 } })).toBe(false)
  expect(codex({ type: 'task_started', turn_id: 'new' })).toBe(true)
  expect(codex({ turn_id: 'old' })).toBe(false)
  expect(codex({ turn_id: 'new' })).toBe(true)
  expect(codex({ type: 'task_started', turn_id: 'next' })).toBe(true)
  expect(codex({ turn_id: 'new' })).toBe(true)
  expect(codex({ turn_id: 'next' })).toBe(true)
})

test('stable native ids do not repeat after rebinding, but turns remain distinct', () => {
  const w = new ActivityWindow(1)
  const first = (turn_id: string) => w.first('codex', 'file', { payload: { type: 'item_completed', turn_id, item: { id: 'a' } } })
  expect(first('1')).toBe(true)
  expect(first('1')).toBe(false)
  expect(first('2')).toBe(true)
  expect(w.first('claude', 'a', { uuid: 'same' })).toBe(true)
  expect(w.first('claude', 'b', { uuid: 'same' })).toBe(false)
})
