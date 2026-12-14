import { Database } from 'bun:sqlite'
import { createHash } from 'crypto'
import { chmodSync, mkdirSync } from 'fs'
import { join } from 'path'
import type { FleetNotice } from './fleetClient.ts'

const NOTIFIER_KIND = 'notifier-undelivered'
const MONITOR_KIND = 'monitor-silent'
const GAP_KIND = 'delivery-audit-gap'
export const incidentId = /^(?:nu|gap|ms)-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/

export function isInfrastructure(item: FleetNotice): boolean {
  return (
    item.kind === NOTIFIER_KIND || item.kind === GAP_KIND || item.kind === MONITOR_KIND || incidentId.test(item.id)
  )
}

type Counts = { waiting: number; unknown: number; expired: number; accepted: number }
export type Incident =
  | { id: string; revision: number; gap?: false; recovered: boolean; counts: Counts; unclassified?: number }
  | { id: string; revision: 1; gap: true }
  | { id: string; revision: 1 | 2; monitor: true; recovered: boolean }

// Project rather than spread. Neither arbitrary summary/content nor extension
// fields (including extra keys inside counts) may reach Telegram or storage.
export function incidentOf(item: FleetNotice): Incident | null {
  if (
    item.audience !== 'owner' ||
    typeof item.id !== 'string' ||
    !incidentId.test(item.id) ||
    item.runtime !== 'notifier' ||
    item.personality !== 'notifier'
  )
    return null
  const { id, revision, recovered, counts, unclassified } = item
  if (
    item.kind === MONITOR_KIND &&
    id.startsWith('ms-') &&
    item.errorType === 'monitor_silent' &&
    (revision === 1 || revision === 2) &&
    recovered === (revision === 2)
  )
    return { id, revision, monitor: true, recovered }
  if (item.kind === GAP_KIND && id.startsWith('gap-') && item.errorType === 'audit_gap' && revision === 1)
    return { id, revision, gap: true }
  if (item.kind !== NOTIFIER_KIND || !id.startsWith('nu-') || item.errorType !== 'undelivered') return null
  if (
    typeof revision !== 'number' ||
    !Number.isSafeInteger(revision) ||
    revision <= 0 ||
    typeof recovered !== 'boolean' ||
    !counts
  )
    return null
  const { waiting, unknown, expired, accepted } = counts
  if (![waiting, unknown, expired, accepted].every((n) => Number.isSafeInteger(n) && n >= 0)) return null
  // Unclassified is a subset, never a fifth delivery outcome.
  if (
    unclassified !== undefined &&
    (!Number.isSafeInteger(unclassified) ||
      unclassified < 0 ||
      unclassified > waiting + unknown + expired + accepted)
  )
    return null
  if (recovered !== (waiting === 0 && unknown === 0 && expired === 0 && accepted > 0)) return null
  return {
    id,
    revision,
    recovered,
    counts: { waiting, unknown, expired, accepted },
    ...(unclassified === undefined ? {} : { unclassified }),
  }
}

function open(item: Incident): boolean {
  if ('monitor' in item) return !item.recovered
  return item.gap || item.counts.waiting > 0 || item.counts.unknown > 0
}

export function renderIncident(item: Incident): string {
  if ('monitor' in item)
    return item.recovered
      ? 'Журнал iapeer-monitor снова обновляется'
      : 'Журнал iapeer-monitor не обновляется более 10 минут или недоступен'
  if (item.gap) return 'Пробел в журнале доставки сигналов. Данные о доставке могут быть неполными.'
  const title = item.recovered
    ? 'Доставка восстановлена: все сигналы приняты.'
    : open(item)
      ? 'Задержка доставки сигналов'
      : 'Доставка завершена не полностью.'
  const { waiting, unknown, expired, accepted } = item.counts
  return [
    title,
    '',
    'Ожидают доставки: ' + waiting,
    'Приём не подтверждён: ' + unknown,
    'Срок истёк: ' + expired,
    'Приняты: ' + accepted,
    ...(item.unclassified === undefined ? [] : ['', 'Из них с неустановленной причиной: ' + item.unclassified]),
  ].join('\n')
}

export type IncidentTransport = {
  // Stable bot account + chat, never the token. Never migrate an existing message.
  route: string
  send: (text: string) => Promise<number>
  edit: (messageId: number, text: string) => Promise<unknown>
}
type Binding = {
  revision: number
  target: string
  phase: 'new' | 'sending' | 'bound' | 'blocked'
  route: string | null
  message: number | null
  digest: string | null
  nextMs: number
}
type Slot = { busy?: boolean; latest: Incident; timer?: ReturnType<typeof setTimeout> }
const hash = (value: string) => createHash('sha256').update(value).digest('hex')

// The bridge owns all bot locks. A single per-id drain serializes HTTP, while
// revision admission and the pre-send fence are synchronous durable commits.
// No remote call can hold up the shared fleet SSE reader or an approval.
export class NotifierCards {
  private db?: Database
  private slots = new Map<string, Slot>()
  private stopped = false

  constructor(
    private dir: string,
    private transport: () => IncidentTransport | null,
    private log: (event: string, fields: Record<string, unknown>) => void,
    private editGapMs = 3000,
  ) {}

  private store(): Database {
    if (this.db) return this.db
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const path = join(this.dir, 'notifier-cards.sqlite')
    const db = new Database(path, { create: true })
    try {
      chmodSync(path, 0o600)
      db.exec(`PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS cards (
          id TEXT PRIMARY KEY, revision INTEGER NOT NULL, target TEXT NOT NULL,
          phase TEXT NOT NULL DEFAULT 'new', route TEXT, message INTEGER,
          digest TEXT, nextMs INTEGER NOT NULL DEFAULT 0
        )`)
      this.db = db
      return db
    } catch (e) {
      db.close()
      throw e
    }
  }

  observe(item: Incident): void {
    if (this.stopped) return
    const { id, revision } = item
    try {
      const db = this.store()
      // Persist the high-water mark even while an older send/edit is pending,
      // and for a previously unseen terminal row (no historical push).
      db.query(
        `INSERT INTO cards(id,revision,target) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE
        SET revision=excluded.revision,target=excluded.target WHERE excluded.revision>cards.revision`,
      ).run(id, revision, hash(renderIncident(item)))
      const slot = this.slots.get(id)
      if (slot) {
        if (revision > slot.latest.revision) slot.latest = item
        return
      }
      this.slots.set(id, { latest: item })
      this.drain(id)
    } catch {
      this.log('incident.storage-error', { id })
    }
  }

  private drain(id: string): void {
    const slot = this.slots.get(id)
    if (!slot || this.stopped) return
    const item = slot.latest
    const revision = item.revision
    try {
      const db = this.store()
      const row = db.query<Binding, [string]>('SELECT * FROM cards WHERE id=?').get(id)
      if (
        !row ||
        row.revision !== revision ||
        row.phase === 'sending' ||
        row.phase === 'blocked' ||
        (row.phase === 'new' && !open(item))
      )
        return
      const text = renderIncident(item)
      const digest = hash(text)
      // A duplicate revision cannot change its meaning, even after restart.
      if (row.target !== digest || row.digest === digest) return
      const api = this.transport()
      if (!api || (row.route && row.route !== hash(api.route))) {
        this.log('incident.no-route', { id, revision })
        return
      }
      const delay = row.nextMs - Date.now()
      if (delay > 0) {
        slot.timer = setTimeout(
          () => {
            slot.timer = undefined
            this.drain(id)
          },
          Math.min(delay, 2_147_483_647),
        )
        slot.timer.unref()
        return
      }
      const initial = row.phase === 'new'
      if (initial) {
        // sendMessage has no client idempotency key. A crash or uncertain
        // response must leave 'sending' non-retryable, including on restart.
        if (
          !db
            .query("UPDATE cards SET phase='sending',route=? WHERE id=? AND revision=? AND phase='new'")
            .run(hash(api.route), id, revision).changes
        )
          return
      } else {
        if (row.phase !== 'bound' || !row.message) return
        // If Telegram applied an edit but the response is lost, the previous
        // digest no longer proves what is on screen.
        db.query('UPDATE cards SET digest=NULL, nextMs=? WHERE id=?').run(Date.now() + this.editGapMs, id)
      }
      slot.busy = true
      void this.deliver(api, item, row.message, text, digest)
        .catch(() => {
          this.log('incident.storage-error', { id, revision })
        })
        .finally(() => {
          slot.busy = false
          if (!this.stopped && slot.latest.revision > revision) this.drain(id)
          else this.slots.delete(id)
        })
      return
    } catch {
      this.log('incident.storage-error', { id, revision })
    } finally {
      // Synchronous exits must not leave a permanently occupied slot.
      if (!slot.timer && !slot.busy) this.slots.delete(id)
    }
  }

  private async deliver(
    api: IncidentTransport,
    item: Incident,
    message: number | null,
    text: string,
    digest: string,
  ) {
    const { id, revision } = item
    const db = this.store()
    const initial = message === null
    try {
      if (initial) {
        message = await api.send(text)
        if (!Number.isSafeInteger(message) || message <= 0) throw Error('missing receipt')
      } else await api.edit(message!, text)
    } catch (e) {
      const error = e as { error_code?: number; description?: string; parameters?: { retry_after?: number } }
      const code = error?.error_code
      const retry = error?.parameters?.retry_after
      if (code === 429 && typeof retry === 'number' && Number.isSafeInteger(retry) && retry > 0) {
        // Explicit rejection only. Respect the cooldown across restarts.
        db.query('UPDATE cards SET phase=?, nextMs=? WHERE id=?').run(
          initial ? 'new' : 'bound',
          Date.now() + retry * 1000,
          id,
        )
        this.log('incident.rate-limited', { id, revision })
        return
      }
      if (initial) {
        this.log('incident.send-unconfirmed', { id, revision })
        return
      }
      if (!(code === 400 && /message is not modified/i.test(error?.description ?? ''))) {
        // Never replace a deleted or uneditable message with another send.
        if (code === 400 || code === 403) db.query("UPDATE cards SET phase='blocked' WHERE id=?").run(id)
        this.log('incident.edit-failed', { id, revision })
        return
      }
    }
    db.query("UPDATE cards SET phase='bound',message=?,digest=?,nextMs=? WHERE id=?").run(
      message,
      digest,
      Date.now() + this.editGapMs,
      id,
    )
    this.log(initial ? 'incident.sent' : 'incident.edited', { id, revision })
  }

  stop(): void {
    this.stopped = true
    for (const slot of this.slots.values()) clearTimeout(slot.timer)
    this.slots.clear()
    this.db?.close()
  }
}
