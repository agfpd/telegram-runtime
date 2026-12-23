# 07 — Configuration

[Русский](ru/07-конфигурация.md) · **English**

telegram-runtime works out of the box with no configuration. Everything below is optional — environment variables that enable voice transcription, route through a proxy, or tune behavior. Set them in the bridge's launch environment.

## Voice transcription (STT)

Without an STT service, a voice message arrives at the agent as a file. To have it transcribed to text, point the bridge at an OpenAI-compatible transcription endpoint (for example a local `speaches` or `faster-whisper-server`):

| Variable | Default | Meaning |
|----------|---------|---------|
| `TELEGRAM_STT_ENDPOINT` | — | base URL of an OpenAI-compatible `/v1/audio/transcriptions` service; empty disables the primary path |
| `TELEGRAM_STT_MODEL` | endpoint default | model name sent to the endpoint |
| `TELEGRAM_STT_LANGUAGE` | auto-detect | language hint (ISO-639-1: `en`, `ru`, …) |
| `TELEGRAM_STT_PROMPT` | — | optional decoder priming prompt |
| `TELEGRAM_STT_TIMEOUT_MS` | 30000 | timeout for the endpoint request |

A local fallback runs if the endpoint fails or isn't set:

| Variable | Default | Meaning |
|----------|---------|---------|
| `TELEGRAM_STT_FALLBACK_CMD` | `mlx_whisper` | local transcription command; set empty to disable |
| `TELEGRAM_STT_FALLBACK_MODEL` | command default | model flag for the fallback command |
| `TELEGRAM_STT_KEEP_FILE` | off | `1` attaches the raw audio file alongside the transcript |

If both the endpoint and the fallback fail, the voice arrives as a file. A transcript is delivered marked as speech.

## Indicators and rich text

Indicators are on by default; set the variable to `0` to turn one off:

| Variable | Default | Meaning |
|----------|---------|---------|
| `TELEGRAM_TYPING` | on | the typing indicator while the agent works |
| `TELEGRAM_ACTIVITY` | on | activity stream and signatures, host-wide master switch (per-peer toggle is `/activity` in chat) |
| `TELEGRAM_ACTIVITY_DEFAULT` | on | the activity default for a peer that hasn't set it |
| `TELEGRAM_FORMAT` | on | strict-subset formatting of peer messages (docs/04); `0` = send fully literal |

No server-side Markdown parsing is ever used for peer messages. Legacy
`TELEGRAM_RICH*` settings are ignored.

## Owner-facing daemon surfaces

Both are on by default and gated separately on purpose: silencing approval cards must not silence mute reporting, which is a channel of last resort — the peer that would report itself is the one that cannot speak.

| Variable | Default | Meaning |
|----------|---------|---------|
| `TELEGRAM_APPROVAL` | on | approval cards ([04 — Features](04-features.md#human-approval)) |
| `TELEGRAM_NOTICES` | on | peer-mute notices ([04 — Features](04-features.md#mute-peer-notices)) |
| `TELEGRAM_APPROVAL_LOG` | on | structured approval + connection events on stderr |
| `TELEGRAM_NOTICE_LOG` | on | structured notice events on stderr |

## Proxy

If Telegram's API needs a proxy, the bridge honors the first of these that is set:

```
TELEGRAM_RUNTIME_PROXY  →  HTTPS_PROXY  →  HTTP_PROXY
```

## Fine-tuning

You rarely need these — the defaults are tuned. They're listed so the behavior isn't a mystery.

| Variable | Default | Meaning |
|----------|---------|---------|
| `TELEGRAM_TYPING_POLL_MS` | 3000 | how often the agent's busy/idle state is polled |
| `TELEGRAM_TYPING_MIN_MS` | 5000 | minimum time the typing indicator stays up |
| `TELEGRAM_TYPING_CAP_MS` | 1800000 | hard cap on the typing indicator (30 min) |
| `TELEGRAM_PANELOG_BUSY_MS` | 4000 | activity-log age under which the agent counts as busy |
| `TELEGRAM_ACTIVITY_POLL_MS` | 500 | how often the transcript is read for new steps |
| `TELEGRAM_ACTIVITY_EDIT_MS` | 1000 | throttle on editing the activity message |
| `TELEGRAM_ACTIVITY_MAX_STEPS` | 30 | how many recent steps the stream shows |
| `TELEGRAM_OUTBOUND_TIMEOUT_MS` | 30000 | timeout for one send to Telegram |
| `TELEGRAM_OUTBOUND_RETRIES` | 2 | retries on a failed outbound send |
| `TELEGRAM_IAP_SEND_TIMEOUT_MS` | 60000 | timeout for delivering one inbound message to a peer |
| `TELEGRAM_POLL_TIMEOUT_SECONDS` | 30 | Telegram server wait for each `getUpdates` long poll |
| `TELEGRAM_POLL_STALL_MS` | 45000 | hard end-to-end deadline after which a stuck poller generation is replaced; defaults to at least the server wait plus 15 s |
| `TELEGRAM_POLL_STOP_STALL_MS` | 10000 | deadline for grammY's final offset-confirm request while replacing a poller |
| `TELEGRAM_POLL_BOOTSTRAP_MS` | 30000 | end-to-end deadline per `getMe`/`deleteWebhook`; independent startup watchdog adds 5 s, then requires a stopped generation within `TELEGRAM_POLL_STOP_STALL_MS` + 5 s or exits nonzero |
| `TELEGRAM_POLL_HEARTBEAT_MS` | 300000 | interval for aggregated per-bot polling-health events |
| `TELEGRAM_POLL_LOG` | on | structured polling events on stderr; `0` disables them |
| `TELEGRAM_NEW_TIMEOUT_MS` | 300000 | timeout for the `/new` command (5 min) |
| `TELEGRAM_COMPACT_TIMEOUT_MS` | 300000 | timeout for the `/compact` command (5 min) |

## What iapeer sets

These come from the launch environment iapeer provides; you don't set them by hand.

| Variable | Default | Meaning |
|----------|---------|---------|
| `IAPEER_ROOT` | `~/.iapeer` | the iapeer state root (bot store, manifest, logs) |
| `TELEGRAM_RUNTIME_IAPEER_BIN` | resolved | path to the `iapeer` binary for control commands |
| `IAP_BIN` | `iapeer` | the binary used to deliver messages to peers |

## Profile writes

`prepare`, `interface`, `self-config` and the live `/activity` handler patch only
their own fields through the core cooperative profile lock
(`<peer-cwd>/.iapeer/.peer-profile.lock`). Profile reads for mutation happen
inside the lock; unrelated fields and unchanged file bytes are preserved.
Malformed JSON, filesystem errors and lock contention beyond 2 seconds fail
closed, with no unlocked fallback. Do not delete a lock while a writer might
still be running. Migration requires updating all profile writers together;
an older bridge can still overwrite newer fields.

The runtime ships a generated core writer, not the core dependency graph.
`vendor/peer-profile.provenance.json` records upstream commit and SHA-256 hashes;
CI regenerates it with pinned Bun. A persistent `.iapeer/.peer-profile.protocol`
marker is checked inside the lock. An incompatible marker fails closed without
rewriting the profile or marker; an operator must coordinate protocol migrations.

## Fixed values

These are compiled in, not configurable: a message is chunked at 4096 characters, an attachment is capped at 50 MB, and voice files (`.ogg`/`.oga`) are sent as Telegram voice messages.

## Durable inbound messages (submission v2)

Without a queue and without opt-in, legacy send is unchanged. Once enabled
the queue is sticky; neither 0 nor legacy-new-only bypasses it. Controls
and approval callbacks are not queue submissions.

### Offline transition from core .183 / bridge .20

Follow core docs/28-submission-upgrade in full. Before changing either
store, pause ingress, drain **both** sides, reconcile uncertain/review
work, stop all old writers including dormant launch jobs, and test a
coordinated backup in isolation. The bridge database is
`$IAPEER_ROOT/state/telegram/<owner>/submissions/queue.sqlite`.
Check each existing v1 database read-only:
`SELECT count(*) FROM inputs WHERE phase NOT IN ('delivered','cancelled','legacy','rejected','conflict')`
must return zero. Resolve anomalous records separately; do not delete them.
Check space and test migration on a copy before crossing the core boundary.

Do not use the .183 online updater. The operator runs
`bash "$next" resolve-submission --upgrade-v2` offline from the verified
.184 distribution in a real terminal. **The core commit is irreversible
even before the bridge starts.** Record storeId. Install .184, start its
worker and verify clean state per core docs/28. Set TELEGRAM_SUBMISSION=2
in each owner's .iapeer/runtimes/telegram/launch.env before starting.
With the .21 package verified and available and core pointing to the
installed .184 executable, use the one-shot installer flag only:

    TELEGRAM_SUBMISSION_UPGRADE=2 TELEGRAM_RUNTIME_IAP_BIN="$core" "$core" update-runtime telegram
    "$core" start "$owner" telegram

The update affects all users. Only start a previously active, still stopped
managed peer. For manual supervisors see core docs/28. A detected v1 queue
blocks automatic replacement. First open requires an authenticated v2 probe
with ready=true and maxAccepted=0. Check submission.enabled, polling,
one controlled delivery and release before reopening ingress. On failure
keep ingress closed. The v2 schema fences .20 writers. Recover forward on
the same stores; rollback only to compatible v2 binaries. Never restore a
stale counter, change owner identity or independently reset either store.

### Operation and limits

All bots share a serialized ingest slot and one dispatch slot. The logical
192 MiB ceiling per root budgets 48 MiB main including free pages, indexes
and fences, 50 each for rollback and statement journals, 21 each for ingest
and dispatch, 2 margin. Temporary sorting is in memory. Dormant stores reduce
available space; a conflicting active writer or insufficient migration space
stops startup. No online vacuum. Normal logs, delivered inbox and filesystem
overhead are separate. External disk exhaustion requires restoring space.

Prepared bytes are committed before advancing the Telegram offset. Local
pressure evicts oldest released delivered/cancelled rows first; protected
work reserves completion space. Exhaustion pauses that bot with a warning
and automatic retries. Act promptly: Telegram does not retain updates forever.
Exact bot/chat/message matches win. After eviction an unseen ID at or below
that bot/chat boundary may be late **or** out of order. Reject explicitly,
never replay; confirm notification before offset advancement. Same for
oversize input (16000 UTF-16 units prepared, 20 MiB per incoming file).

The bridge pins storeId and serializes admission by owner using v2:N:UUID.
An ambiguous response triggers status before retry with the identical ID.
Capacity (5) is not core acceptance. Status and terminal release continue
independently. Only after local terminal commit, including rejections, retry
--release until confirmed or expired. Expiry elsewhere, conflict or counter
mismatch stops processing for reconciliation. Never resend disputed work.
Inspect read-only: `SELECT seq,id,target,phase,failures,released FROM inputs ORDER BY seq DESC LIMIT 20`.
Delivery means runtime acceptance, not a model reply. Since 0.31.24,
`review` holds only the disputed input. Keep its payload and poll the same ID;
never replay or release it while disputed. Existing pending and new inputs
for that target proceed in order; queued and sending still serialize them.
Update the core first: an older v2 worker may still hold the target. No
database migration or manual drain. Protected reviews still consume quota.
Rejected and legacy records are not eviction candidates.

On entry to review the bridge attempts one owner warning (a reply in the
original private chat); check `submission.warning-sent` or
`submission.warning-failed`. No repeated alerts on normal polling or restart.
Only delivered identifies the receiving runtime for typing and activity;
queued and review may identify a pin or an attempt. Observation remains
bounded by `TELEGRAM_TYPING_CAP_MS`.

Isolated checks in a repository with dependencies and baseline history:

    bun scripts/proof-queue-budget.ts
    bun scripts/proof-queue-offset.ts
    bun scripts/proof-queue-update.ts /path/to/iapeer
    bun scripts/proof-submission.ts /path/to/iapeer
    bun scripts/proof-submission.ts /path/to/iapeer --review
    bun scripts/proof-review.ts
    bun scripts/proof-submission.ts /path/to/iapeer --before-admission
