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

test('ordinary public titles do not depend on topic, language, punctuation or a verb', () => {
  for (const title of [
    'Checking the API key permission options', 'API key', 'Credentials and password settings',
    'Параметры ключа API', 'Ключ — права доступа', 'Проверяю токен', 'Checking secret',
    'Почта — шаг 2 из 3', 'Кнопка «Войти» (Chrome)', 'UI/UX', '登录设置', 'Profile',
    'Браузер; OAuth2 и SSO', 'Новый документ', 'Open the private key settings',
  ]) expect(call(title)[0].label).toBe(title)
})

test('mask value spans and links, not the entire title', () => {
  for (const value of [
    'https://example.org/path', 'example.org', 'user@example.org', 'tg://abc', '#news', '@account',
    '/tmp/config', '123456', 'sk-live', 'ghp_abcdefghijk', 'AKIAEXAMPLE123456789',
    'abcdefghijklmnopqrstuvwxyz', 'abCdEfGhIjKl', '--verbose', 'fetch(url)', '$HOME',
    'abc=def', 'token=very-private', 'password: rose bud', 'ключ = значение', 'Bearer abc',
    'sk-\u200blive', 'password="two words"', 'api_key:abcd', 'https://host/path?key=unsafe',
  ]) {
    const label = call('Options ' + value)[0].label
    expect(label).toContain('Options')
    expect(label).toContain('…')
    expect(label).not.toContain(value)
  }
})

test('values do not survive separators or a quoted assignment', () => {
  for (const text of ['API key=VALUE', 'API key: VALUE', 'Bearer VALUE', 'password = "VALUE data"',
    'Access_token:VALUE', 'cookie=VALUE; other=VALUE', 'ключ: VALUE', 'https://example.org/?a=VALUE']) {
    expect(call('Options ' + text)[0].label).not.toContain('VALUE')
  }
})

test('control handling and safe clipping', () => {
  expect(call('Checking\nusers\tand\u202E roles\u0000')[0].label).toBe('Checking users and roles')
  expect(call('Профиль\u200b Chrome')[0].label).toBe('Профиль Chrome')
  expect(call('界'.repeat(500))[0].label).toBe('界'.repeat(179) + '…')
  const long = call('word '.repeat(10000))[0].label!
  expect(long.length).toBeLessThanOrEqual(180)
  expect(long.endsWith('…')).toBe(true)
  expect(call('word '.repeat(34) + 'sk-live-abc12345678901234567890123')[0].label).not.toContain('sk-')
})

test('no title means just the truthful tool name; no fallback to other fields', () => {
  for (const value of [undefined, null, {}, ['Checking account'], '', '\u0000', 'https://example.org',
    'Checking IAP → alice', 'Checking \x60id\x60', 'Checking JS; return data'])
    expect(call(value)).toEqual([{ tool: 'Computer Use' }])
  expect(call('Checking account', 'other')).toEqual([{ tool: 'JavaScript' }])
  expect(read({ type: 'event_msg', payload: { type: 'item_completed', thread_id: thread, turn_id: 't',
    item: { id: 'call-1', type: 'McpToolCall', server: 'cua_repl', tool: 'js', arguments: { title: 'Checking account' } },
  } })).toEqual([])
})
