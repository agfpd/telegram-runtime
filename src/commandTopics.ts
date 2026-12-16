// Display only: literal command positions in a small, single-line shell grammar.
// Never expand, run, or show arguments. No look-ahead for commands after an
// unsupported construct. Separators inside quotes are just data.
const actions = new Map([
  ['git status', 'состояние Git'], ['git ls-remote', 'удалённые ссылки Git'],
  ['npm view', 'метаданные npm'], ['git diff', 'различия Git'],
  ['git log', 'история Git'], ['git rev-parse', 'ревизия Git'],
  ['bun test', 'тесты Bun'], ['npm test', 'тесты npm'], ['tsc', 'проверка TypeScript'],
])
const utilities = new Map([
  ['rg', 'поиск текста'], ['grep', 'поиск текста'], ['find', 'поиск файлов'],
  ['ls', 'список файлов'], ['cat', 'вывод данных'], ['tail', 'конец вывода'],
  ['head', 'начало вывода'], ['sed', 'обработка текста'], ['wc', 'подсчёт'],
  ['jq', 'обработка JSON'], ['sqlite3', 'SQLite'], ['pwd', 'рабочая папка'],
])
const allowed = new Set([
  ...utilities.keys(), 'git', 'npm', 'bun', 'tsc', 'cd', 'echo', 'printf',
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
        ? actions.get(bin + ' ' + arg) : actions.get(bin)
      const fallback = utilities.get(bin)
      if (label) specific.add(label)
      else if (fallback) general.add(fallback)
      if (specific.size === 3) break
      bin = arg = ''
    } else if (!bin) {
      if (/^[A-Za-z_][A-Za-z_0-9]*=/.test(part)) continue
      if (!allowed.has(part)) break
      bin = part
    } else if (!arg) arg = part
  }
  return [...specific, ...general].slice(0, 3)
}
