// Display only: literal command positions in a small, single-line shell grammar.
// Never expand, run, or show arguments. No look-ahead for commands after an
// unsupported construct. Separators inside quotes are just data.
const actions = new Set([
  'git status', 'git ls-remote', 'npm view', 'git diff', 'git log', 'git rev-parse',
  'bun test', 'npm test', 'tsc',
])
const utilities = new Set([
  'rg', 'grep', 'find', 'ls', 'cat', 'tail', 'head', 'sed', 'wc', 'jq', 'sqlite3', 'pwd',
])
const allowed = new Set([
  ...utilities, 'git', 'npm', 'bun', 'tsc', 'cd', 'echo', 'printf',
  'date', 'sort', 'uniq', 'cut', 'tr', 'true', 'false', 'diff', 'ps',
])
// Alternatives are disjoint by first character. Quotes can occur mid-word;
// only plain $name is supported in double quotes or unquoted.
const token = /&&|\|\||[;|]|(?:'[^']*'|"(?:[^"$\\`!]|\$(?=[A-Za-z_]))*"|\$(?=[A-Za-z_])|[^ \t;&|'"$\\`!#<>(){}\[\]])+/y

export function commandTopics(cmd: string): string[] {
  if (!cmd || cmd.length > 4096 || /[\r\n\0]|<</.test(cmd)) return []
  const specific = new Set<string>()
  const general = new Set<string>()
  let bin = '', arg = ''
  let cursor = 0
  while (cursor <= cmd.length) {
    while (cmd[cursor] === ' ' || cmd[cursor] === '\t') cursor++
    token.lastIndex = cursor
    const part = cursor === cmd.length ? ';' : token.exec(cmd)?.[0]
    if (!part) break
    cursor += part.length
    if (part[0] === ';' || part[0] === '|' || part === '&&') {
      if (!bin && part !== ';') break
      const label = bin === 'git' || bin === 'npm' || bin === 'bun'
        ? bin + ' ' + arg : bin
      if (actions.has(label)) specific.add(label)
      else if (utilities.has(bin)) general.add(bin)
      if (specific.size === 3) break
      bin = arg = ''
    } else if (!bin) {
      if (/^[A-Za-z_][A-Za-z_0-9]*=/.test(part)) continue
      if (!allowed.has(part)) break
      bin = part
    } else if (!arg) arg = part
  }
  // rg and grep used to share a label. Keep the third topic visible
  // even when both are present.
  return [...specific, ...general].slice(0, general.has('rg') && general.has('grep') ? 4 : 3)
}
