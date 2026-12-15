import { createConnection, createServer } from 'node:net'
import { expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, symlinkSync, lstatSync, rmSync, statSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { assessmentId, AssessmentActivity } from '../src/assessmentActivity.ts'
import { AssessmentIngress } from '../src/assessmentIngress.ts'
import { createGuardedPollingFetch } from '../src/pollingSupervisor.ts'

const id = '01234567-89ab-cdef-0123-456789abcdef'
const marker = '[iapeer assessment v1 id=' + id + ']\nassess'
const quoted = '<iap from="peer"><msg>\n' + marker + '</msg></iap>'
const fixture = () => mkdtempSync(join(tmpdir(), 'assessment-'))
const enable = (dir: string) => writeFileSync(join(dir, 'enabled.json'), '{"v":1,"enabled":true}')

test('only exact native line one, not IAP, spaces, CRLF, upper case or missing LF', () => {
  expect(assessmentId(marker)).toBe(id)
  for (const bad of [
    quoted,
    ' ' + marker,
    marker.replace('\n', '\r\n'),
    marker.replace(id, id.toUpperCase()),
    marker.split('\n')[0],
  ]) {
    expect(assessmentId(bad)).toBeNull()
  }
})

test('active fence is session-, identity-, time- and id-scoped and real input overrides it', () => {
  const dir = fixture()
  try {
    mkdirSync(join(dir, 'active'))
    const g = new AssessmentActivity(dir, 'claude', 'claude-a', 'session.jsonl')
    const record = {
      v: 1,
      identity: 'claude-a',
      sessionId: 'session',
      id,
      atMs: 200,
      expiresMs: 300,
      source: 'night',
    }
    const put = (delta: object) =>
      writeFileSync(join(dir, 'active/claude-a.json'), JSON.stringify({ ...record, ...delta }))
    for (const delta of [
      { sessionId: 'other' },
      { identity: 'claude-b' },
      { id: 'x' },
      { expiresMs: 250 },
      { v: 2 },
    ]) {
      put(delta)
      expect(g.silent(250)).toBe(false)
    }
    put({})
    expect(g.silent(250)).toBe(true)
    g.hidden({ type: 'user', timestamp: new Date(220).toISOString(), message: { content: quoted } })
    expect(g.silent(250)).toBe(false)
  } finally {
    rmSync(dir, { recursive: true })
  }
})

test('Claude: real branch and service branch keep their own parent chain across tool results', () => {
  const g = new AssessmentActivity('', 'claude', 'claude-a', 's.jsonl')
  const user = (uuid: string, content: unknown) => ({ type: 'user', uuid, message: { content } })
  g.hidden(user('u', quoted))
  g.hidden(user('s', [{ type: 'text', text: marker }]))
  expect(g.hidden({ type: 'assistant', parentUuid: 'u' })).toBe(false)
  expect(g.hidden({ ...user('tool', [{ type: 'tool_result', content: quoted }]), parentUuid: 's' })).toBe(true)
  g.hidden(user('real', quoted))
  expect(g.hidden({ type: 'assistant', parentUuid: 'tool' })).toBe(true)
  expect(g.hidden({ type: 'assistant', parentUuid: 'real' })).toBe(false)
  expect(g.silent()).toBe(false)
})

test('Codex: UserMessage / user_message / response_item, late tool routed by turn', () => {
  const g = new AssessmentActivity('', 'codex', 'codex-a', 's.jsonl')
  g.hidden({
    type: 'event_msg',
    payload: {
      type: 'item_completed',
      turn_id: 's',
      item: { type: 'UserMessage', content: [{ type: 'text', text: marker }] },
    },
  })
  expect(g.silent()).toBe(true)
  g.hidden({ type: 'event_msg', payload: { type: 'user_message', turn_id: 'r', message: quoted } })
  expect(g.hidden({ type: 'response_item', payload: { type: 'function_call', turn_id: 's' } })).toBe(true)
  expect(g.hidden({ type: 'response_item', payload: { type: 'function_call', turn_id: 'r' } })).toBe(false)
  expect(
    g.hidden({
      type: 'response_item',
      payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: marker }] },
    }),
  ).toBe(true)
})

test('OpenCode: reversed user text/info, parent links, replay, same IDs in another launch', () => {
  const g = new AssessmentActivity('', 'opencode', 'opencode-a', 's.jsonl')
  let seq = 0
  const row = (properties: object, launchID = 'one') =>
    g.hidden({
      schema: 1,
      identity: 'opencode-a',
      sessionID: 's',
      launchID,
      seq: ++seq,
      type: 'info' in properties ? 'message.updated' : 'message.part.updated',
      properties,
    })
  row({ part: { messageID: 'us', type: 'text', text: marker } })
  row({ info: { id: 'us', role: 'user' } })
  row({ info: { id: 'as', role: 'assistant', parentID: 'us' } })
  row({ info: { id: 'u', role: 'user' } })
  row({ part: { messageID: 'u', type: 'text', text: quoted } })
  row({ info: { id: 'a', role: 'assistant', parentID: 'u' } })
  row({ info: { id: 'us', role: 'user' } })
  expect(g.silent()).toBe(false)
  expect(row({ part: { messageID: 'as', type: 'tool' } })).toBe(true)
  expect(row({ part: { messageID: 'a', type: 'tool' } })).toBe(false)
  expect(row({ part: { messageID: 'as', type: 'tool' } }, 'two')).toBe(false)
})

test('ingress: opt-in, atomic global before lookup, health of ALL polls, restart, dropout, disable', async () => {
  const dir = fixture()
  const file = join(dir, 'ingress/telegram.json')
  const read = () => JSON.parse(readFileSync(file, 'utf8'))
  let now = 100000,
    before = 0,
    unavailable = true
  const start = () =>
    new AssessmentIngress(
      dir,
      new Set(['a', 'b']),
      '7',
      (key) => {
        try {
          before = read().lastUserMs
        } catch {
          /* simulated disk failure */
        }
        if (key === 'b' && unavailable) throw Error('directory unavailable')
        return 'agent'
      },
      () => now,
    )
  let writer = start()
  try {
    writer.tick('a', [])
    expect(existsSync(file)).toBe(false)
    enable(dir)
    writer = start()
    expect(read().healthySinceMs).toBe(0)
    writer.tick('a', [{ message: { from: { id: 8 } } }])
    expect(read().lastUserMs).toBe(0)
    expect(read().healthySinceMs).toBe(0)
    writer.tick('b', [])
    expect(read().healthySinceMs).toBe(0)
    writer.tick('a', [])
    expect(read().healthySinceMs).toBe(now++)
    const batch = [{ message: { from: { id: 8 } } }, { message: { from: { id: 7 }, voice: { file_id: 'secret' } } }]
    const guarded = createGuardedPollingFetch({
      botKey: 'a',
      generation: 1,
      stallMs: 1000,
      stopStallMs: 1000,
      heartbeatMs: 1000,
      log: () => {},
      fetch: async () => Response.json({ ok: true, result: batch }),
      observe: (rows) => writer.tick('a', rows),
    })
    const response = await guarded.fetch('https://fixture/getUpdates')
    expect(before).toBe(now)
    expect(read().byPeer).toEqual({ agent: now })
    expect(JSON.stringify(read())).not.toContain('secret')
    expect((await response.json()).result).toEqual(batch)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(statSync(join(dir, 'ingress')).mode & 0o777).toBe(0o700)
    writer.stop()
    writer = start()
    expect(read().byPeer.agent).toBe(now)
    expect(read().healthySinceMs).toBe(0)
    writer.tick('b', [{ callback_query: { from: { id: 7 } } }])
    expect(read().lastUserMs).toBe(now)
    writer.tick('b', [])
    writer.tick('a', [])
    expect(read().healthySinceMs).toBe(0)
    writer.stop()
    writer = start()
    unavailable = false
    now++
    writer.tick('b', [])
    writer.tick('a', [])
    expect(read().byPeer.agent).toBe(now - 1)
    expect(read().healthySinceMs).toBe(now)
    now += 30000
    writer.tick('a', [])
    now += 15001
    writer.tick()
    expect(read().healthySinceMs).toBe(0)
    writer.tick('b', [])
    expect(read().healthySinceMs).toBe(now)
    writer.tick('a', null)
    expect(read().healthySinceMs).toBe(0)
    rmSync(file)
    mkdirSync(file)
    now++
    writer.tick('a', batch)
    rmSync(file, { recursive: true })
    writer.tick()
    expect(read().byPeer.agent).toBe(now)
    expect(read().healthySinceMs).toBe(0)
    rmSync(join(dir, 'enabled.json'))
    writer.tick()
    now++
    writer.tick('a', batch)
    expect(read().updatedMs).toBe(now - 1)
  } finally {
    writer.stop()
    rmSync(dir, { recursive: true })
  }
})

test('OpenCode: tool before parent metadata in the same journal batch', () => {
  const g = new AssessmentActivity('', 'opencode', 'opencode-a', 's.jsonl')
  const rows = [
    { part: { messageID: 'as', type: 'tool' } },
    { info: { id: 'as', role: 'assistant', parentID: 'us' } },
    { part: { messageID: 'us', type: 'text', text: marker } },
    { info: { id: 'us', role: 'user' } },
  ].map((properties, seq) => ({
    schema: 1,
    identity: 'opencode-a',
    sessionID: 's',
    launchID: 'L',
    seq,
    type: 'info' in properties ? 'message.updated' : 'message.part.updated',
    properties,
  }))
  g.indexOpenCodeBatch(rows.map((r) => JSON.stringify(r)))
  expect(g.hidden(rows[0])).toBe(true)
})

test('EOF binding after active removal: seed native boundary without replay, including rotation', () => {
  const dir = fixture()
  try {
    const file = join(dir, 'events.jsonl')
    const lines = [
      { info: { id: 'us', role: 'user' } },
      { part: { messageID: 'us', type: 'text', text: marker } },
      { info: { id: 'as', role: 'assistant', parentID: 'us' } },
    ].map((properties, seq) =>
      JSON.stringify({
        schema: 1,
        identity: 'opencode-a',
        sessionID: 's',
        launchID: 'L',
        seq,
        type: 'info' in properties ? 'message.updated' : 'message.part.updated',
        properties,
      }),
    )
    writeFileSync(file + '.1', lines.join('\n') + '\n')
    writeFileSync(file, '')
    const oc = new AssessmentActivity(dir, 'opencode', 'opencode-a', file)
    oc.seed(0)
    expect(oc.silent()).toBe(true)
    for (const [rt, row] of [
      ['codex', { type: 'event_msg', payload: { type: 'user_message', message: marker } }],
      ['claude', { type: 'user', message: { content: marker } }],
    ] as const) {
      writeFileSync(file, JSON.stringify(row) + '\n')
      const g = new AssessmentActivity(dir, rt, rt + '-a', file)
      g.seed(statSync(file).size)
      expect(g.silent()).toBe(true)
    }
  } finally {
    rmSync(dir, { recursive: true })
  }
})

test('live challenge: old healthy file cannot mask lost writes, gaps or disable', async () => {
  const dir = mkdtempSync('/tmp/tg-live-')
  const sock = join(dir, 'telegram.sock'),
    file = join(dir, 'ingress/telegram.json')
  let now = 100000
  enable(dir)
  const writer = new AssessmentIngress(
    dir,
    new Set(['a']),
    '42',
    () => 'peer',
    () => now,
  )
  const probe = (nonce = id) =>
    new Promise<any>((resolve, reject) => {
      const client = createConnection(sock, () => {
        client.write('{"v":1,')
        client.write(JSON.stringify({ nonce }).slice(1) + '\n')
      })
      let text = ''
      client.setTimeout(1000, () => client.destroy(Error('timeout')))
      client.on('data', (chunk) => {
        text += chunk
      })
      client.on('error', reject)
      client.on('close', () => resolve(text ? JSON.parse(text) : null))
    })
  try {
    await Bun.sleep(15)
    expect(statSync(sock).mode & 0o777).toBe(0o600)
    expect((await probe()).healthySinceMs).toBe(0)
    writer.tick('a', [])
    const old = readFileSync(file, 'utf8')
    now += 17
    expect(await probe()).toEqual({ ...JSON.parse(old), updatedMs: now, nonce: id })
    expect(await probe('bad')).toBeNull()
    // Simulate unavailable storage, then present the still-fresh old bytes.
    rmSync(file)
    mkdirSync(file)
    writer.tick('a', [{ message: { from: { id: 42 } } }])
    rmSync(file, { recursive: true })
    writeFileSync(file, old)
    expect(await probe()).toEqual({
      v: 1,
      source: 'telegram',
      updatedMs: now,
      healthySinceMs: 0,
      nonce: id,
      lastUserMs: now,
      byPeer: { peer: now },
    })
    expect(readFileSync(file, 'utf8')).toBe(old)
    now++
    writer.tick('a', [])
    expect((await probe()).healthySinceMs).toBe(now)
    now += 45001
    expect((await probe()).healthySinceMs).toBe(0)
    rmSync(join(dir, 'enabled.json'))
    writer.tick()
    await Bun.sleep(10)
    expect(existsSync(sock)).toBe(false)
  } finally {
    writer.stop()
    rmSync(dir, { recursive: true })
  }
})

test('binding during a partial marker leaves it in the tail; no artificial LF across text blocks', () => {
  const dir = fixture()
  try {
    const file = join(dir, 's.jsonl')
    const g = new AssessmentActivity(dir, 'claude', 'claude-a', file)
    const native = (content: unknown) => ({ type: 'user', sessionId: 's', message: { content } })
    expect(g.hidden(native(marker.split('\n').map((text) => ({ type: 'text', text }))))).toBe(false)
    writeFileSync(file, '{}\n' + JSON.stringify(native(marker)).slice(0, -10))
    expect(g.seed(statSync(file).size)).toBe(3)
  } finally {
    rmSync(dir, { recursive: true })
  }
})

test('ingress never replaces a regular file or symlink at the listener path', async () => {
  for (const link of [false, true]) {
    const dir = mkdtempSync('/tmp/tg-nonsock-')
    const path = join(dir, 'telegram.sock')
    enable(dir)
    writeFileSync(link ? path + '.target' : path, 'reserved')
    if (link) symlinkSync(path + '.target', path)
    const ino = lstatSync(path).ino
    const writer = new AssessmentIngress(dir, new Set(['a']), '42', () => 'peer')
    try {
      await Bun.sleep(50)
      expect(lstatSync(path).ino).toBe(ino)
      expect(readFileSync(path, 'utf8')).toBe('reserved')
    } finally {
      writer.stop()
      rmSync(dir, { recursive: true })
    }
  }
})

for (const replace of [false, true]) {
  test(replace ? 'replacement socket wins during stale probe' : 'active foreign listener stays bound', async () => {
    const dir = mkdtempSync('/tmp/tg-live-')
    const path = join(dir, 'telegram.sock')
    enable(dir)
    const live = replace ? path + '.new' : path
    const server = createServer(client => client.end('foreign'))
    await new Promise<void>(resolve => server.listen(live, resolve))
    const ino = statSync(live).ino
    if (replace) {
      // SIGKILL leaves a real stale endpoint. Queue the failed connect,
      // then replace its inode before the async error callback can run.
      const proc = Bun.spawn([process.execPath, '-e',
        "require('net').createServer().listen(process.argv[1],()=>process.kill(process.pid,'SIGKILL'))", path],
        { stdout: 'ignore', stderr: 'ignore' })
      await proc.exited
      expect(statSync(path).isSocket()).toBe(true)
      expect(statSync(path).ino).not.toBe(ino)
    }
    const writer = new AssessmentIngress(dir, new Set(['a']), '42', () => 'peer')
    try {
      if (replace) renameSync(live, path)
      await Bun.sleep(80)
      expect(statSync(path).ino).toBe(ino)
      const reply = await new Promise<string>((resolve, reject) => {
        const c = createConnection(path)
        c.setTimeout(1000, () => c.destroy(Error('timeout')))
        c.on('error', reject)
        c.once('data', chunk => { resolve(chunk.toString()); c.destroy() })
      })
      expect(reply).toBe('foreign')
    } finally {
      writer.stop()
      server.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
}

test('stopping an incumbent cannot unlink a replacement at its old path', async () => {
  const dir = mkdtempSync('/tmp/tg-displaced-')
  const path = join(dir, 'telegram.sock')
  enable(dir)
  const writer = new AssessmentIngress(dir, new Set(['a']), '42', () => 'peer')
  try {
    await Bun.sleep(50)
    expect(lstatSync(path).isSocket()).toBe(true)
    renameSync(path, path + '.old')
    writeFileSync(path, 'keep')
    writer.stop()
    await Bun.sleep(50)
    expect(readFileSync(path, 'utf8')).toBe('keep')
  } finally {
    writer.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('unmapped owner hold is bounded by the 4h window, not extended by outages or empty polls', () => {
  const dir = fixture()
  enable(dir)
  let now = 100000
  const writer = new AssessmentIngress(dir, new Set(['a']), '7', () => undefined, () => now)
  const read = () => JSON.parse(readFileSync(join(dir, 'ingress/telegram.json'), 'utf8'))
  try {
    writer.tick('a', [{ message: { from: { id: 7 } } }])
    now += 4 * 3600000 - 1
    writer.tick('a', [])
    expect(read().healthySinceMs).toBe(0)
    writer.tick('a', null)
    now++
    writer.tick('a', [])
    expect(read().healthySinceMs).toBe(now)
    expect(read().lastUserMs).toBe(100000)
    expect(read().byPeer).toEqual({})
  } finally {
    writer.stop()
    rmSync(dir, { recursive: true })
  }
})
