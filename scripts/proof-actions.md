# Offline Codex activity A/B

Run from the isolated candidate with dependencies present. No bot credentials,
model, daemon, package installation or live Telegram endpoint required.

```sh
base=$(mktemp -d)
git archive a9f19c4 | tar -x -C "$base"
ln -s "$PWD/node_modules" "$base/node_modules"
sh scripts/proof-action-watch.sh "$base"
bun scripts/proof-actions.ts "$base" /path/to/local/rollout-BORIS.jsonl /path/to/local/rollout-CUA.jsonl
bun scripts/proof-actions.ts "$base" /path/to/local/rollout-BORIS.jsonl --dense
```

The watcher proof uses real watchPeerTurn on disposable copies, temporary HOME,
synthetic JSONL and a Bot API spy. The checkpoint lands between polls; duplicate
and late receipts must not cause a fourth API call. The offline replay uses the
local mixed-call recording (ordinals 3525–3529) and optional CUA recording
(ordinal 6174). Do not commit recordings. Replay prints only the selected
display frames and counts. For the benchmark, action rows through 3529 are
preloaded once and binned by 500 ms; each run includes JSON parsing, projection
and display. Alternate A/B order; discard 10 warmups; measure 100 runs per side.
Default simulates at most six empty ticks per gap; --dense drops all empty ticks.
Frames counts nonempty primary batches, NOT HTTP calls. Idle render work is
skipped only on the candidate. Times cover the entire trace, not network latency,
model or command execution. No throttling, checkpoints or file reads in timing.

Only session-matched native iapeer MCP completions are receipts. No CLI inference.
A detail waits for an ordinary frame or collapse; after a checkpoint it cannot
start a status, so a late detail without further work can be absent. The active
tail is bounded; collapse retains the latest nested action and six receipts with
an overflow count. Public CUA titles outside the UI vocabulary fall back to a
generic action. The transcript selector remains the existing cwd/mtime selector.
