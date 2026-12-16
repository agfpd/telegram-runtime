import { expect, test } from 'bun:test'
import { commandTopics } from '../src/commandTopics.ts'

test('only literal command positions and verbs, with priority over generic pipeline tools', () => {
  expect(commandTopics('v="$HOME/some folder"; x="$v/sub dir"; cd repo; git status -sb; git branch -r|head; git ls-remote origin; npm view pkg; ls'))
    .toEqual(['git status', 'git ls-remote', 'npm view'])
  expect(commandTopics("A='git status; npm view' B=git rg 'git ls-remote|npm view' path | head -5"))
    .toEqual(['rg', 'head'])
  expect(commandTopics('false && git status || git status')).toEqual(['git status'])
})

test('no labels from quoted, assigned, escaped, substituted, commented or heredoc text', () => {
  for (const cmd of [
    "echo 'abc; git status; npm view'",
    'printf "%s" "abc | git status && npm view"',
    'cmd="git status; git ls-remote"; "$cmd"',
    'x=git; $x status', 'git "$verb"', 'git status=foo',
    'echo \\; git status', 'echo "$(' + 'git status)"',
    'echo foo # ; git status', "echo 'unfinished; git status",
    "cat <<'EOF'\ngit status; npm view\nEOF", 'echo <(git status)',
    'eval "git status"', 'if true; then git status; fi',
    'echo "' + '$var'.repeat(800) + '; git status',
    'echo ' + 'x'.repeat(4096) + '; git status',
  ]) expect(commandTopics(cmd)).toEqual([])
})

test('keeps literal utilities distinct without dropping the previously visible third topic', () => {
  expect(commandTopics('tail input | grep needle | sed expr')).toEqual(['tail', 'grep', 'sed'])
  expect(commandTopics('tail input | rg needle | grep word | sed expr')).toEqual(['tail', 'rg', 'grep', 'sed'])
})
