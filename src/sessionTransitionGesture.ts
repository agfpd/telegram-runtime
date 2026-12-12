// Display classifier, not shell evaluation or authorization. Keep this
// grammar aligned with Web: one direct iapeer self-fresh invocation, never
// a heuristic over narration, descriptions, arguments to other tools, or output.
export function isSessionTransitionCommand(input: unknown): boolean {
  if (typeof input !== 'string') return false
  let source = input.replace(/^[ \t\n]+|[ \t\n]+$/g, '')
  const argv: string[] = []
  // The only permitted expansion is the supervised CLI entry point in argv[0].
  const iapBin = source.match(/^(?:\$IAP_BIN|\$\{IAP_BIN\}|"\$IAP_BIN"|"\$\{IAP_BIN\}")(?=[ \t])/)
  if (iapBin) {
    argv.push('iapeer')
    source = source.slice(iapBin[0].length)
  }
  let word: string | undefined
  let quote: "'" | '"' | undefined
  for (let i = 0; i < source.length; i++) {
    const c = source[i]!
    if (quote === "'") {
      if (c === "'") quote = undefined
      else word += c
    } else if (c === '\\') {
      const next = source[++i]
      if (!next || next === '\n' || next === '\r') return false
      // In double quotes a backslash before an ordinary character is literal.
      word = (word ?? '') + (quote === '"' && !'"\\$`'.includes(next) ? '\\' : '') + next
    } else if (quote === '"') {
      if (c === '"') quote = undefined
      else if (c === '$' || c === '`' || c === '!') return false
      else word += c
    } else if (c === "'" || c === '"') {
      word ??= ''
      quote = c
    } else if (c === ' ' || c === '\t') {
      if (word !== undefined) { argv.push(word); word = undefined }
    } else {
      // Unquoted expansion, operators, control characters, comments. Do not
      // drop a compound step just because its first command is maintenance.
      if ('$\x60;&|<>(){}[]*?!'.includes(c) || c <= '\x1f' || c === '\x7f' ||
          ((c === '#' || c === '~') && word === undefined)) return false
      word = (word ?? '') + c
    }
  }
  if (quote) return false
  if (word !== undefined) argv.push(word)
  const [bin, verb, flag, note] = argv
  if (!bin || /[\x00-\x1f\x7f]/.test(bin) || (bin !== 'iapeer' && !bin.endsWith('/iapeer')) || verb !== 'self-fresh') return false
  if (argv.length === 2 || (argv.length === 3 && flag === '--on-next-input')) return true
  const body = argv.length === 4 && flag === '--message' && !note?.startsWith('--')
    ? note : argv.length === 3 && flag?.startsWith('--message=') ? flag.slice('--message='.length) : undefined
  // Candidate CLI requires nonempty plain text; LF and tab are allowed.
  return body !== undefined && !!body.trim() && body.length <= 16_000 && !/[\x00-\x08\x0b-\x1f\x7f]/.test(body)
}
