import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, statSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  NotifierCards,
  incidentOf,
  renderIncident,
  type Incident,
  type IncidentTransport,
} from '../src/notifierCard.ts'
import { FleetFace } from '../src/fleetFace.ts'
import type { FleetNotice } from '../src/fleetClient.ts'

const id = 'nu-f04ae237-86fd-419b-b43c-99baf39846d2'
function item(revision: number, waiting = revision, expired = 0): Extract<Incident, { counts: unknown }> {
  return {
    id,
    revision,
    recovered: !waiting && !expired,
    counts: { waiting, unknown: 0, expired, accepted: waiting ? 0 : 3 },
  }
}
function notice(rev: number): FleetNotice {
  return {
    ...item(rev),
    audience: 'owner',
    kind: 'notifier-undelivered',
    personality: 'notifier',
    runtime: 'notifier',
    errorType: 'undelivered',
    createdMs: 1,
    lastMs: 2,
    expiresMs: 8640000000000000,
    summary: 'secret',
    content: 'secret',
    model: 'secret',
    count: 1,
  }
}
const wait = () => Bun.sleep(8)
function stand(gap = 0) {
  const dir = mkdtempSync(join(tmpdir(), 'tg-card-'))
  const calls: string[] = []
  const events: string[] = []
  const api: IncidentTransport = {
    route: 'fixture-owner',
    send: async (text) => {
      calls.push('send ' + text)
      return 123
    },
    edit: async (n, text) => {
      calls.push('edit ' + n + ' ' + text)
    },
  }
  const start = () =>
    new NotifierCards(
      dir,
      () => api,
      (ev, fields) => events.push(ev + JSON.stringify(fields)),
      gap,
    )
  let cards = start()
  return {
    dir,
    api,
    calls,
    events,
    offer: (n: Incident) => cards.observe(n),
    restart() {
      cards.stop()
      cards = start()
    },
    close() {
      cards.stop()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

test('projection: no raw content, extensions or dynamic labels; expired is not recovered', () => {
  const raw = { ...notice(2), counts: { ...item(2).counts, more: 'secret' } }
  expect(incidentOf(raw)).toEqual(item(2))
  expect(renderIncident(incidentOf(raw)!)).not.toContain('secret')
  expect(renderIncident(item(3, 0, 1))).not.toContain('восстановлена')
  for (const delta of [
    { audience: 'operator' },
    { id: 'n1' },
    { revision: 0 },
    { revision: 1.5 },
    { revision: Number.MAX_SAFE_INTEGER + 1 },
    { recovered: true },
    { counts: { waiting: 'secret' } },
    { counts: { ...item(2).counts, expired: -1 } },
    { kind: 'peer-mute' },
  ]) {
    expect(incidentOf({ ...raw, ...delta } as FleetNotice)).toBeNull()
  }
})

test('in-flight revisions collapse to max, same payload is not edited, durable route and revision survive restart', async () => {
  const s = stand()
  try {
    let finish!: (n: number) => void
    s.api.send = async (text) => {
      s.calls.push('send ' + text)
      return new Promise<number>((resolve) => {
        finish = resolve
      })
    }
    s.offer(item(1))
    for (let i = 100; i >= 1; i--) s.offer(item(i))
    expect(s.calls).toHaveLength(1)
    finish(123)
    await wait()
    expect(s.calls).toHaveLength(2)
    expect(s.calls[1]).toStartWith('edit 123 ')
    expect(s.calls[1]).toContain('доставки: 100')
    s.offer(item(101, 100))
    await wait()
    s.restart()
    s.offer(item(101, 100))
    s.offer(item(99))
    await wait()
    expect(s.calls).toHaveLength(2)
    s.api.route = 'another-owner'
    s.offer(item(102, 0))
    await wait()
    expect(s.calls).toHaveLength(2)
    s.api.route = 'fixture-owner'
    s.offer(item(102, 0))
    await wait()
    expect(s.calls[2]).toContain('восстановлена')
    const db = join(s.dir, 'notifier-cards.sqlite')
    expect(statSync(db).mode & 0o777).toBe(0o600)
    expect(readFileSync(db).includes('fixture-owner')).toBe(false)
  } finally {
    s.close()
  }
})

test('unseen terminal has no push, stale open does not resurrect it, higher revision may reopen', async () => {
  const s = stand()
  try {
    s.offer(item(5, 0, 1))
    s.restart()
    s.offer(item(4))
    expect(s.calls).toHaveLength(0)
    s.offer(item(6))
    await wait()
    s.offer(item(7, 0, 1))
    await wait()
    expect(s.calls).toHaveLength(2)
    expect(s.calls[1]).toContain('Срок истёк: 1')
    s.offer(item(8))
    await wait()
    expect(s.calls[2]).toStartWith('edit 123 ')
  } finally {
    s.close()
  }
})

test('ambiguous send, malformed receipt, or crash while in flight: no retry even on a new revision', async () => {
  for (const mode of ['timeout', 'invalid', 'crash']) {
    const s = stand()
    try {
      s.api.send = async () => {
        s.calls.push('send')
        if (mode === 'timeout') throw Error('secret')
        if (mode === 'crash') return new Promise<number>(() => {})
        return 0
      }
      s.offer(item(1))
      await wait()
      s.restart()
      s.offer(item(2))
      await wait()
      expect(s.calls).toEqual(['send'])
      expect(s.events.join('')).not.toContain('secret')
    } finally {
      s.close()
    }
  }
})

test('uncertain edit retries only edit; not modified confirms; deleted card not replaced', async () => {
  const s = stand()
  try {
    s.offer(item(1))
    await wait()
    s.api.edit = async (n) => {
      s.calls.push('edit ' + n)
      throw Error('secret')
    }
    s.offer(item(2))
    await wait()
    s.restart()
    s.api.edit = async (n) => {
      s.calls.push('edit ' + n)
      throw { error_code: 400, description: 'Bad Request: message is not modified' }
    }
    s.offer(item(2))
    await wait()
    s.offer(item(2))
    await wait()
    expect(s.calls).toHaveLength(3)
    s.api.edit = async (n) => {
      s.calls.push('edit ' + n)
      throw { error_code: 400, description: 'message to edit not found' }
    }
    s.offer(item(3))
    await wait()
    s.restart()
    s.offer(item(4))
    await wait()
    expect(s.calls.slice(1)).toEqual(['edit 123', 'edit 123', 'edit 123'])
  } finally {
    s.close()
  }
})

test('fail closed on unreadable/corrupt state before first HTTP request', async () => {
  const s = stand()
  try {
    writeFileSync(join(s.dir, 'notifier-cards.sqlite'), 'not-a-database')
    s.offer(item(1))
    await wait()
    expect(s.calls).toHaveLength(0)
    expect(s.events[0]).toContain('storage-error')
  } finally {
    s.close()
  }
})

test('legacy history/one-shot guard unchanged; incident GET snapshot ignores legacy seeding, disappearance is not success', async () => {
  const s = stand()
  const legacy: string[] = []
  const old = { ...notice(2), kind: 'peer-mute', id: 'n1' }
  let rows = [old, notice(2)]
  const face = new FleetFace({
    base: 'http://fixture',
    startedMs: 10,
    deps: { fetch: (async () => Response.json({ notices: rows })) as unknown as typeof fetch },
    notice: {
      onNotice: (n) => {
        legacy.push(n.id)
      },
      onIncident: s.offer,
    },
  })
  try {
    await face.reconcile()
    await wait()
    rows = [...rows, { ...old, id: 'n2', createdMs: 20 }]
    await face.reconcile()
    await face.reconcile()
    rows = []
    await face.reconcile()
    expect(legacy).toEqual(['n2'])
    expect(s.calls).toHaveLength(1)
    rows = [notice(3)]
    await face.reconcile()
    await wait()
    expect(s.calls[1]).toStartWith('edit 123 ')
  } finally {
    face.stop()
    s.close()
  }
})

test('gap projection cannot render free text or be confused with notifier counts', () => {
  const gap = { ...notice(1), kind: 'delivery-audit-gap', errorType: 'audit_gap', id: id.replace('nu-', 'gap-') }
  const safe = incidentOf(gap)!
  expect(safe).toEqual({ id: gap.id, revision: 1, gap: true })
  expect(renderIncident(safe)).not.toContain('secret')
  expect(incidentOf({ ...gap, revision: 2 })).toBeNull()
  expect(incidentOf({ ...gap, id })).toBeNull()
  expect(incidentOf({ ...notice(1), id: gap.id })).toBeNull()
})
test('conflicting same revision never overrides a durable decision', async () => {
  const s = stand()
  try {
    s.offer(item(1))
    await wait()
    s.restart()
    s.offer(item(1, 0))
    await wait()
    expect(s.calls).toHaveLength(1)
    s.offer(item(Number.MAX_SAFE_INTEGER, 0))
    await wait()
    expect(s.calls[1]).toContain('восстановлена')
  } finally {
    s.close()
  }
})
test('only an explicit 429 can reopen the initial send after retry_after', async () => {
  const s = stand()
  try {
    const success = s.api.send
    s.api.send = async () => {
      s.calls.push('rejected')
      throw { error_code: 429, parameters: { retry_after: 1 } }
    }
    s.offer(item(1))
    await wait()
    s.restart()
    s.api.send = success
    s.offer(item(2))
    await Bun.sleep(100)
    expect(s.calls).toEqual(['rejected'])
    await Bun.sleep(1000)
    expect(s.calls).toHaveLength(2)
    expect(s.calls[1]).toContain('доставки: 2')
  } finally {
    s.close()
  }
})

test('unclassified is a subset: a cause-only change edits the same card and cannot inflate outcomes', async () => {
  const s = stand()
  try {
    for (const n of [-1, 1.5, 3, NaN]) expect(incidentOf({ ...notice(2), unclassified: n })).toBeNull()
    s.offer(incidentOf({ ...notice(2), unclassified: 2 })!)
    await wait()
    s.offer(incidentOf({ ...notice(2), revision: 3, unclassified: 0 })!)
    await wait()
    expect(s.calls).toHaveLength(2)
    expect(s.calls[0]).toContain('Из них с неустановленной причиной: 2')
    expect(s.calls[1]).toStartWith('edit 123 ')
    expect(s.calls[1]).toContain('Из них с неустановленной причиной: 0')
    expect(s.calls[1]).toContain('Ожидают доставки: 2')
  } finally {
    s.close()
  }
})

test('monitor-silent: only two legal states, static text, no restored-only push or duplicate on restart', async () => {
  const { counts, ...raw } = notice(1)
  const silent = {
    ...raw,
    id: id.replace('nu-', 'ms-'),
    kind: 'monitor-silent',
    errorType: 'monitor_silent',
    recovered: false,
  }
  const restored = { ...silent, revision: 2, recovered: true }
  for (const delta of [
    { revision: 3 },
    { revision: 2 },
    { recovered: true },
    { errorType: 'undelivered' },
    { id },
  ]) {
    expect(incidentOf({ ...silent, ...delta })).toBeNull()
  }
  const s = stand()
  try {
    s.offer(incidentOf({ ...restored, id: restored.id.replace('f04a', 'a04a') })!)
    expect(s.calls).toHaveLength(0)
    s.offer(incidentOf(silent)!)
    await wait()
    s.restart()
    s.offer(incidentOf(silent)!)
    s.offer(incidentOf(restored)!)
    await wait()
    s.restart()
    s.offer(incidentOf(silent)!)
    s.offer(incidentOf(restored)!)
    await wait()
    expect(s.calls).toEqual([
      'send Журнал iapeer-monitor не обновляется более 10 минут или недоступен',
      'edit 123 Журнал iapeer-monitor снова обновляется',
    ])
  } finally {
    s.close()
  }
})
