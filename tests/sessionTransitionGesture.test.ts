import { describe, expect, test } from 'bun:test'
import { claudeLineEvents, codexLineEvents, createOpencodeJournalParser } from '../src/cli.ts'
import { isSessionTransitionCommand } from '../src/sessionTransitionGesture.ts'

// The grammar vectors are shared with the Web Activity implementation.
const hidden = [
  'iapeer self-fresh',
  ' /iapeer self-fresh --on-next-input\n',
  '"/opt/core path/iapeer" self-fresh --message "a literal note; not another command"',
  `'/tmp/bin/iapeer' 'self-fresh' '--message' 'First line
<iap>This is a quotation</iap>
It'\\''s still one argument'`,
  'iapeer self-fresh --message=--literal',
  'iapeer self-fresh --message="a note with \\$ and \\"quotes\\""',
  '$IAP_BIN self-fresh --message note',
  '"${IAP_BIN}" self-fresh --on-next-input',
]
const visible = [
  'printf "%s" "iapeer self-fresh --on-next-input"',
  'grep self-fresh ./docs.md',
  'bun wrapper.ts iapeer self-fresh --on-next-input',
  'other-iapeer self-fresh',
  'command iapeer self-fresh',
  "'$IAP_BIN' self-fresh",
  '${OTHER_BIN} self-fresh',
  'iapeer self-fresh --message "$(cat note.txt)"',
  'iapeer self-fresh --message note; printf work',
  'iapeer self-fresh --on-next-input && git status',
  'iapeer self-fresh | cat',
  'iapeer self-fresh\nprintf other\n',
  'iapeer self-fresh >result.txt',
  'iapeer self-fresh --message --literal',
  'iapeer self-fresh --message ""',
  'iapeer self-fresh --on-next-input extra',
  'iapeer self-fresh --message "unclosed',
  'iapeer self-fresh --message "bad\rnote"',
  'iapeer\u00a0self-fresh',
]
describe('Activity classifies only a complete direct invocation', () => {
  for (const command of hidden) test(`hide ${JSON.stringify(command)}`, () => expect(isSessionTransitionCommand(command)).toBe(true))
  for (const command of visible) test(`keep ${JSON.stringify(command)}`, () => expect(isSessionTransitionCommand(command)).toBe(false))
  test('Claude drops only the native Bash block, not neighboring work or MCP', () => {
    const shell = (name: string, command: string, description: string) => ({ type: 'tool_use', name, input: { command, description } })
    const line = { type: 'assistant', message: { content: [
      shell('Bash', hidden[4]!, 'innocent description'),
      shell('Bash', visible[0]!, 'Read docs quoting self-fresh'),
      shell('mcp__test__Bash', hidden[0]!, 'MCP call quoting self-fresh'),
      { type: 'text', text: 'iapeer self-fresh' },
    ] } }
    expect(claudeLineEvents(line)).toEqual([
      { tool: 'Bash', label: 'Read docs quoting self-fresh' },
      { tool: 'Bash', label: 'MCP call quoting self-fresh' },
    ])
  })
  test('Codex uses structured cmd and exact native tool name', () => {
    const line = (name: string, args: string) => ({ type: 'response_item', payload: { type: 'function_call', name, arguments: args } })
    const args = (cmd: string) => JSON.stringify({ cmd, description: 'self-fresh' })
    expect(codexLineEvents(line('exec_command', args(hidden[0]!)))).toEqual([])
    expect(codexLineEvents(line('exec_command', args(visible[0]!)))).toEqual([{ tool: 'exec_command', label: 'printf' }])
    expect(codexLineEvents(line('mcp__test__exec_command', args(hidden[0]!)))).toEqual([{ tool: 'exec_command' }])
    expect(codexLineEvents(line('exec_command', 'null'))).toEqual([{ tool: 'exec_command' }])
  })
  test('OpenCode matches the native bash part before MCP normalization', () => {
    const parser = createOpencodeJournalParser(undefined, ['test'])
    const line = (seq: number, tool: string, command: string) => ({ schema: 1, seq, type: 'message.part.updated',
      properties: { part: { type: 'tool', id: String(seq), tool,
        state: { status: 'running', input: { command, description: 'Quotes self-fresh' } } } } })
    expect(parser.events(line(1, 'bash', hidden[1]!))).toEqual([])
    expect(parser.events(line(2, 'bash', visible[0]!))).toEqual([{ tool: 'bash', label: 'Quotes self-fresh' }])
    expect(parser.events(line(3, 'test_bash', hidden[1]!))).toEqual([{ tool: 'bash', label: 'Quotes self-fresh' }])
  })
})
