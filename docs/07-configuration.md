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

## Durable inbound messages (submission v1)

Existing installations use `iapeer send`. For the first switch, pause owner input, let legacy traffic finish, upgrade the core and verify that `iapeer submission --protocol` exits 0 with `{"version":1,"ready":true}`. Start the upgraded bridge with `TELEGRAM_SUBMISSION=1`. The first probe must succeed before polling starts. Look for `submission.enabled` and polling heartbeats before resuming. No automatic fallback: once enabled, even unsetting the variable or setting 0 retains v1. Keep the same owner and state directory. Do not downgrade to a bridge that ignores this queue.

The bridge commits the prepared message, attachment bytes and request UUID to `$IAPEER_ROOT/state/telegram/<owner>/submissions/queue.sqlite` before confirming the Telegram offset. The source key is bot ID, chat ID and message ID. Do not delete the database or restore it independently. Delivered/cancelled entries keep deduplication metadata, not payloads. The normal media inbox is separate. Before commit, a download or storage failure holds that bot's polling; correct the underlying problem promptly, while Telegram still retains the update. Control commands and approval callbacks do not go through this queue.

Delivery is FIFO per target, not across bots. Inspect `SELECT seq,id,target,phase,failures FROM inputs ORDER BY seq DESC LIMIT 20` read-only. Unknown results trigger status checks with backoff; only an unconfirmed UUID that the core cannot find may be submitted again with the same payload. Queued or sending is not delivery; delivered is runtime acceptance, not a model reply. Review holds later messages for that target until resolved in the core. Conflict/rejected stop automatic attempts and retain the failed payload for inspection. Do not resend uncertain messages.

For emergency recovery only, after pausing input and reconciling outstanding requests, `TELEGRAM_SUBMISSION=legacy-new-only` freezes local v1 work and uses the old guarantees for **new** sources only. It does not stop jobs already in the core or guarantee ordering across that switch. Restore v1 with a compatible core and bridge, not by clearing the queue.
