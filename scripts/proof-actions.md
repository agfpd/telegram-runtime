# Offline Codex activity A/B

Run from the isolated candidate with dependencies present. No bot credentials,
model, daemon, package installation or live Telegram endpoint required.

```sh
base=$(mktemp -d)
git archive v0.31.4 | tar -x -C "$base"
ln -s "$PWD/node_modules" "$base/node_modules"
old=$(mktemp -d)
git archive v0.31.15 | tar -x -C "$old"
sh scripts/proof-action-watch.sh "$old"
bun scripts/proof-actions.ts "$base" /path/to/local/rollout-BORIS.jsonl /path/to/local/rollout-CUA.jsonl
bun scripts/proof-actions.ts "$base" /path/to/local/rollout-BORIS.jsonl --dense
```

The watcher proof uses real watchPeerTurn on disposable copies, temporary HOME,
synthetic JSONL and a Bot API spy. The checkpoint lands between polls; duplicate
and late receipts must not cause a fifth API call. The offline replay uses the
local command and mixed-call recording (ordinals 2993 and 3525–3529) and optional CUA recording
(ordinal 6174). Do not commit recordings. Replay prints only the selected
display frames and counts. For the benchmark, action rows through 3529 are
preloaded once and binned by 500 ms; each run includes JSON parsing, projection
and display. Alternate A/B order; discard 10 warmups; measure 100 runs per side.
Default simulates at most six empty ticks per gap; --dense drops all empty ticks.
Frames counts nonempty primary batches, NOT HTTP calls. Idle render work is
skipped on both sides. Times cover the entire trace, not network latency,
model or command execution. No throttling, checkpoints or file reads in timing.

Only session-matched native iapeer MCP completions are receipts. No CLI inference.
A bare IAP arrow with a destination and channel denotes transport confirmation,
not a read receipt. Queue, pending, unknown and failed outcomes retain their labels.
A detail waits for an ordinary frame or collapse; after a checkpoint it cannot
start a status, so a late detail without further work can be absent. The active
tail is bounded; collapse retains the latest nested action and six receipts with
an overflow count. Public CUA titles retain their original language. Without a usable public title,
the heading is just Computer Use. The transcript selector remains the existing cwd/mtime selector.

## Command topics vs v0.31.4

For an isolated incremental comparison, export v0.31.4 with dependencies linked
as above and run `bun scripts/proof-command-topics.ts /path/to/v0.31.4 ROLLOUT`.
The first 383 CommandExecution records are replayed through both parsers with
one render per record. "named" counts any heading other than generic terminal
command; "lost" counts previously named
rows now generic. No arguments are printed. The example command is ordinal
3528, not the wrapper output 3529.

"In command" lists literal command positions, not steps proven to have run.
Only the shell's exit code is shown. Parsing stops at unsupported syntax;
multiline inputs, heredocs and inputs over 4096 UTF-16 units are skipped.

## Wake / resume regression

Run `bun scripts/proof-resume.ts "$base" [local-resume-rollout]` from the
candidate. Optional recording: Dec 15 06:10:12.921Z inbound, old cutoff ordinal
5558, first live actions through 5568. The offline counter never displays record
contents. The independent synthetic A/B runs watchPeerTurn in isolated child
homes with a Bot API spy. Before: 639 historical steps at a late bind. After:
no old tool or receipt in **any** frame, including partial lines and a late
completion from an old turn. Harness time is compressed.

A file seen at dispatch has an inode/offset fence even outside the mtime window.
The fresh-file path uses native time; an unknown restored large file without
a fresh header has a bounded 2 MiB recovery suffix. Missing or invalid native
timestamps fail closed. Codex discovery reads only the first line (1 MiB cap).
The existing newest-matching-cwd selector is not an identity guarantee for
parallel sessions sharing the same cwd. The watcher is not a durable log.


## Computer Use titles vs v0.31.6

Run `bash scripts/proof-public-title.sh /path/to/v0.31.6 ROLLOUT` on the
local Dec 16 recording (15:40:00–15:48:59 Moscow time). The incident-specific
projection requires ripgrep with PCRE2 and passes only timestamps and public
titles to the replay, never a complete tool call. No titles in the report.
It expects exactly 32 records, not an arbitrary transcript format. Test cases
for missing, quoted, sensitive and overlong titles are in tests/cuaTitle.test.ts.
Timing covers 32 synthetic calls containing just those projected titles and a
render per call. 200 alternating A/B passes after 20 warmups; no live tools.
