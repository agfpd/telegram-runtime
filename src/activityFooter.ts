import { chunkFormatted, type Formatted } from './outboundFormat.ts'

// Reserve space before splitting. Entity offsets refer to the body only;
// never create a standalone notification for a signature.
export function signedChunks(body: Formatted, summary: string, limit = 4096): Formatted[] {
  const suffix = summary ? '\n\n' + summary : ''
  const chunks = chunkFormatted(body, limit - suffix.length)
  for (const chunk of chunks) chunk.text += suffix
  return chunks
}
