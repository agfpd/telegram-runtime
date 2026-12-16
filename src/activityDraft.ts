import { randomInt } from 'node:crypto'
import type { Bot } from 'grammy'
import { plainFallback, type Formatted } from './outboundFormat.ts'

// One owner DM selected by local configuration, never by a Telegram command.
// https://core.telegram.org/bots/api#sendmessagedraft — 30s preview, NOT a
// message id. Empty text would display "Thinking…", not clear the preview.
export function activityDraft(bot: Bot, chat: string, onFailure: () => void) {
  let id = randomInt(1, 0x7fffffff)
  let controller: AbortController | undefined
  let disabled = false
  let paused = false
  let sentAt = 0
  const reset = () => {
    controller?.abort()
    controller = undefined
    sentAt = 0
    id = randomInt(1, 0x7fffffff)
  }
  return {
    reset,
    pause() {
      paused = true
      reset()
      return () => { paused = false }
    },
    ready(now: number, changed: boolean) {
      return !paused && !disabled && !controller && (changed || now - sentAt >= 20_000)
    },
    show(text: string, now: number) {
      sentAt = now
      const current = controller = new AbortController()
      const signal = AbortSignal.any([current.signal, AbortSignal.timeout(4000)])
      void (async () => {
        try {
          await bot.api.sendMessageDraft(Number(chat), id, text, undefined, signal)
        } catch {
          if (!current.signal.aborted) {
            disabled = true // drop optional preview for this turn, never fall back to sendMessage
            onFailure()
          }
        } finally {
          if (controller === current) controller = undefined
        }
      })()
    },
  }
}

// Append outside all entities. Never split an answer or create a footer-only
// notification; account for links expanded by the existing plain retry too.
export function appendActivityFooter(chunks: Formatted[], summary: string, limit: number) {
  const last = chunks.at(-1)
  if (!last?.text.trim() || !summary) return
  const suffix = '\n\n' + summary
  if (last.text.length + suffix.length > limit || plainFallback(last).length + suffix.length > limit) return
  last.text += suffix
}
