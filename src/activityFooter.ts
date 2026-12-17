import { plainFallback, type Formatted } from './outboundFormat.ts'

// Append outside all entities. Never split an answer or create a footer-only
// notification; account for links expanded by the existing plain retry too.
export function appendActivityFooter(chunks: Formatted[], summary: string, limit: number) {
  const last = chunks.at(-1)
  if (!last?.text.trim() || !summary) return
  const suffix = '\n\n' + summary
  if (last.text.length + suffix.length > limit || plainFallback(last).length + suffix.length > limit) return
  last.text += suffix
}
