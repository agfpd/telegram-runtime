import { chunkFormatted, type Formatted } from './outboundFormat.ts'

export type ContextSize = number | { used: number; capacity: number }

export function promptSize(sample: ContextSize | null): string {
  if (sample === null) return ''
  const { used, capacity } = typeof sample === 'number' ? { used: sample, capacity: 0 } : sample
  if (!Number.isSafeInteger(used) || used <= 0) return ''
  const k = (n: number) => Math.round(n / 1000) + 'k'
  return k(used) + (Number.isSafeInteger(capacity) && capacity >= used ? '/' + k(capacity) : '')
}

export const signatureCaption = (summary: string) => summary ? '────────\n' + summary : ''
export const signatureSuffix = (summary: string) => summary ? '\n' + signatureCaption(summary) : ''

// Budget includes the whole suffix. Preserve prompt size if a late balance
// would overflow; never cut a window, an entity, or the original message.
export function signature(runtime: string, model: string, sample: ContextSize | null, limits: string, space = Infinity) {
  const title = [runtime, model].filter(Boolean).join(' · ')
  const size = promptSize(sample)
  const metrics = [size, limits].filter(Boolean).join(' · ')
  const full = [title, metrics].filter(Boolean).join('\n')
  if (signatureSuffix(full).length <= space) return full
  return [title, size].filter(Boolean).join('\n')
}

// Reserve space before splitting. Entity offsets refer to the body only;
// never create a standalone notification for a signature.
export function signedChunks(body: Formatted, summary: string, limit = 4096): Formatted[] {
  const suffix = signatureSuffix(summary)
  const chunks = chunkFormatted(body, limit - suffix.length)
  for (const chunk of chunks) chunk.text += suffix
  return chunks
}
