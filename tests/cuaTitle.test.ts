import { expect, test } from 'bun:test'
import { codexActivityParser, renderActivity } from '../src/cli.ts'

const thread = '01a27c43-8692-76f1-8207-d5cc4192c93c'
const read = codexActivityParser('rollout-test-' + thread + '.jsonl')
const call = (title: unknown, namespace = 'mcp__cua_repl') => read({
  type: 'response_item', payload: {
    type: 'function_call', namespace, name: 'js',
    arguments: JSON.stringify({ title, code: 'Checking private data', secret: 'PRIVATE', url: 'https://example.com' }),
  },
})

test('Public Computer Use titles preserve language, spelling and hyphenation', () => {
  for (const title of [
    'Проверяю доступность кабинетов Example и Demo',
    'Проверяю активный профиль Chrome',
    'Проверяю авторизацию для отправки писем',
    'Проверяю способы входа Example',
    'Сверяю доступные варианты входа',
    'Проверяю условия пробного аккаунта',
    'Checking Browser sign-in permissions',
    'Selecting TXT for the DKIM public key',
    'Locating TXT in Example’s dropdown',
    'Verifying manual DNS scope without granting Demo access',
    'Confirming sender-only records and tracking settings',
    'Проверяю доступ к приложениям и браузерам',
  ]) {
    expect(call(title)).toEqual([{ tool: 'Computer Use', label: title }])
    expect(renderActivity('Working', call(title), false)).not.toContain(title)
  }
})

test('reject the entire unsafe title and never use other fields or tool output as fallback', () => {
  for (const title of [
    undefined, null, {}, ['Checking account'], '', 'Checking\naccount', 'Checking\u202Euser',
    'Checking\u0000data', 'Checking\u200bdata', 'Checking users\tand roles',
    'Checking https://example.org', 'Checking example.org', 'Checking user@example.org',
    'Checking /tmp/config', 'Checking tg://abc', 'Checking #news', 'Checking @account',
    'Checking 123456', 'Checking sk-live', 'Checking Bearer abc', 'Checking API key',
    'Проверяю токен', 'Checking secret', 'Checking abcdefghijklmnopqrstuvwxyz',
    'Checking abCdEfGhIjKl', 'Checking --verbose', 'Checking IAP → alice',
    'Checking fetch(url)', 'Checking echo data', 'Checking $HOME', 'Checking `id`',
    'Checking JS; return data', 'Checking abc=def', 'Checking public key abc', "Checking 'data'", 'Checking 🔑 account',
    'Checking ' + 'word '.repeat(100),
  ]) expect(call(title)).toEqual([{ tool: 'Computer Use', label: 'Run automation' }])
  expect(call('Checking account', 'other')).toEqual([{ tool: 'JavaScript' }])
  expect(read({ type: 'event_msg', payload: { type: 'item_completed', thread_id: thread, turn_id: 't',
    item: { id: 'call-1', type: 'McpToolCall', server: 'cua_repl', tool: 'js', arguments: { title: 'Checking account' } },
  } })).toEqual([])
})
