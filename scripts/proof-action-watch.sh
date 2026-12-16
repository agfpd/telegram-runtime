#!/bin/sh
# Run from candidate root. Test-only exports on disposable copies; no network.
set -eu
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
ln -s "$PWD/node_modules" "$root/node_modules"
ln -s "$PWD/vendor" "$root/vendor"
mkdir -p "$root/.codex/sessions"
for variant in before after; do
  source_dir=$PWD
  if [ "$variant" = before ]; then source_dir=$1; fi
  cp -R "$source_dir/src" "$root/src"
  cp "$source_dir/package.json" "$root/"
  echo 'export { watchPeerTurn, checkpointActivity }' >> "$root/src/cli.ts"
  cat > "$root/watch.ts" <<'TS'
import { watchPeerTurn, checkpointActivity } from './src/cli.ts'
import { appendFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import assert from 'node:assert/strict'
assert.equal(homedir(), process.env.HOME)
const thread = '01a27c43-8692-76f1-8207-d5cc4192c93c'
const path = homedir() + '/.codex/sessions/rollout-fixture-' + thread + '.jsonl'
const target = { personality: 'mock', cwd: homedir(), runtime: 'codex' }
writeFileSync(path, JSON.stringify({ type: 'session_meta', payload: { id: thread, cwd: target.cwd } }) + '\n')
const append = (obj) => appendFileSync(path, JSON.stringify({ timestamp: new Date().toISOString(), ...obj }) + '\n')
const done = (item) => append({ type: 'event_msg', payload: { type: 'item_completed', thread_id: thread, turn_id: 't', item } })
const receipt = (id, fields = {}) => done({ type: 'McpToolCall', id, server: 'iapeer', tool: 'send_to_peer', status: 'completed',
  arguments: { personality: 'alice', message: 'SECRET' },
  result: { structuredContent: { ok: true, delivered_to: { personality: 'alice', runtime: 'telegram' }, ...fields } } })
const frames = []
const api = {
  async sendMessage(chat, text) {
    frames.push(text)
    append({ type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', input: 'SECRET' } })
    return { message_id: 1 }
  },
  async editMessageText(chat, id, text) {
    frames.push(text)
    if (frames.length === 2) {
      receipt('a')
      receipt('a')
      receipt('queue', { queued: true })
      receipt('pending', { unconfirmed: true })
      receipt('failed', { ok: false })
      receipt('unknown', { ok: null })
      done({ id: 'exec-1', type: 'CommandExecution', command: ['zsh', '-lc', 'tail SECRET | grep SECRET | sed SECRET'], status: 'completed', exit_code: 0 })
      if (process.argv[2] === 'before') checkpointActivity('mock')
    } else if (frames.length === 3) checkpointActivity('mock')
    else if (frames.length === 4) receipt('late')
  }
}
await watchPeerTurn({ api }, 'local', target)
console.log(process.argv[2], frames)
assert.equal(frames.length, process.argv[2] === 'after' ? 4 : 3)
assert(!frames.join('').includes('SECRET'))
if (process.argv[2] === 'after') {
  assert.equal(frames[3], 'Codex · <1s')
  assert(frames[2].includes('In command: tail · grep · sed'))
  assert.deepEqual(frames[2].split('\n').filter(s => s.startsWith('IAP')), [
    'IAP → alice · telegram',
    'IAP → alice · telegram · queued',
    'IAP → alice · telegram · confirmation pending',
    'IAP → alice · channel unknown · failed',
    'IAP → alice · channel unknown · unknown',
  ])
} else assert(frames[2].includes('транспорт подтвердил'))
TS
  env -i HOME="$root" PATH="$PATH" TELEGRAM_TYPING=0 TELEGRAM_TYPING_MIN_MS=250 \
    TELEGRAM_TYPING_POLL_MS=100 TELEGRAM_ACTIVITY_EDIT_MS=10 TELEGRAM_ACTIVITY_POLL_MS=25 \
    TELEGRAM_ACTIVITY_LOG=0 bun "$root/watch.ts" "$variant"
  rm -rf "$root/src"
done
