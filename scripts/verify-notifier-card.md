# Notifier incident cards — isolated contrast

Requires Bun and a checkout of the unmodified Telegram 0.30.0 tag alongside
the candidate. Use a fresh output directory. No real Telegram credentials,
IAP send, model, trigger or delivery replay. Takes about 75 seconds.

```sh
git worktree add --detach /tmp/tg-before v0.30.0
(cd /tmp/tg-before && bun install --frozen-lockfile)
bun install --frozen-lockfile
bun test tests/notifierCard.test.ts tests/fleetFace.test.ts
bun scripts/verify-notifier-card.ts /tmp/tg-before/src/cli.ts /tmp/tg-proof
```

The two live bridge processes (including grammY) get private home directories,
a fake service-bot credential and a preload that only permits the fixture's
loopback HTTP server. The server implements the fleet GETs, SSE and the Bot
API subset. Inspect `{before,after}/journal.jsonl`, `result.json` and
`bridge-*.log`. The bridge is killed between generations, not reinitialized
in-process. No fake clock: the missed event waits for the real 60 s reconcile.

* Before: one ordinary notice, including a deliberately unsafe fixture field;
  no update on recovery. After: the first send is delayed while 100 hints
  arrive. Only the newest aggregate is edited in, a stale revision is ignored,
  revision 102 arrives without SSE and recovery is detected after restart.
  All three edits target message 101. No fixture prose reaches this card.
* A **different** incident times out after the server records the send.
  Restart and a newer revision must not cause another send. A missed audit
  gap gets one fixed message despite burst/restart. Both versions retain
  legacy one-shot peer-mute routing and history suppression.
* `unclassified` is part of the four counts, not another outcome. Expiry is
  not acceptance. Missing rows do not imply recovery. No unbound terminal
  incident creates a push. Bound incidents can change again at higher revisions.

## Durability and limits

The existing notices switch and role=approval service bot are used. No agent
route or model is involved. Keep `<IAPEER_ROOT>/state/telegram/notifier-cards.sqlite`
with the bridge across upgrades and rollback. One row per stable id is retained
(including terminal/uncertain rows); no automatic deletion. Stores revision,
digests of aggregate text and route, delivery phase, message id and cooldown;
no task text, raw error, credential or chat id. A missing database on a new
host cannot be distinguished from first installation. Do not delete it to retry.

[sendMessage](https://core.telegram.org/bots/api#sendmessage) has no documented
client idempotency key. A durable `sending` fence precedes the request. Timeout,
lost response or crash before recording the receipt can mean **zero or one**
visible message; never send a replacement blindly. Even a crash before the
HTTP request may therefore prevent delivery. A confirmed 429 with retry_after
allows retry after the cooldown. An unknown binding requires human inspection.
[editMessageText](https://core.telegram.org/bots/api#editmessagetext) is retried
only against the pinned message; not-modified confirms convergence. A deleted or
uneditable message is not recreated. Correctness requires a retained board row
for reconciliation (terminal TTL: one day), stable route, intact local storage
and one active writer. No read receipt or atomic cross-system commit is implied.
