# Changelog

All notable changes to **telegram-runtime** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Granular history begins at the initial public release (0.16.5); earlier work
predates the public repository.

## [0.31.25] - 2026-12-28

- Restore the model, context and available limit windows in signatures from supervised Codex terminals. Read only the live supervisor's selected parent and witnessed bytes. A missing or conflicting binding leaves the runtime label alone. No profile or submission v2 migration.

## [0.31.24] - 2026-12-23

- Keep a disputed submission under review without blocking later messages to that peer, including existing backlog. Requires the matching core scheduling fix for end-to-end progress; no submission v2 migration.
- Link delivery warnings to the original private message and log Bot API outcomes. Keep typing and activity tracking available for delayed fallback delivery.

## [0.31.23] - 2026-12-22

- Distinguish web, shell and file operations in compact Telegram activity. Show more native actions across Codex, Claude and OpenCode, update failures in place and omit search parameters and file names from tool labels. No profile or submission v2 migration.

## [0.31.22] - 2026-12-21

- Refresh an optional private JPEG cache for bound Telegram bots in the background, independently of polling. See [Local bot avatars](docs/avatars.md). No submission v2 or profile migration.

## [0.31.21] - 2026-12-18

- Bound Telegram submission storage to 192 MiB per root. Use coordinated submission v2 admission, terminal release and replay fences. **Offline upgrade required for v1 installations; no fallback to an older writer.** See configuration.

## [0.31.20] - 2026-12-18

- Use an arrow before the recipient of visible send_to_peer actions in Codex, Claude Code and OpenCode. Keep routing and status separators unchanged.

## [0.31.19] - 2026-12-18

- Separate the signature with a rule and group runtime/model/effort above context and limits. Use one consistent action marker, including peer delivery receipts. Preserve signatures on expanded plain retries and late edits.

## [0.31.18] - 2026-12-18

- Use the existing per-agent /activity setting for both the action stream and all signatures, including proactive sends. Typing remains independent.

## [0.31.17] - 2026-12-18

- Compact prompt size to whole thousands. Pair Codex usage only with the window in that sample. Include observed model identifiers and Codex turn reasoning effort when available, preserving the separate balance line.

## [0.31.16] - 2026-12-18

- Sign every agent text chunk and file caption addressed to a natural Telegram peer, including proactive and consecutive sends. Show the sending runtime and attributable prompt/limit samples, without elapsed time. No extra notification or change to routing.

## [0.31.15] - 2026-12-18

- Protect owner messages and attachments across core maintenance and bridge restarts with opt-in submission v1. See configuration for activation, status checks and rollback limits.

## [0.31.14] - 2026-12-17

- All private chats with Activity enabled now use a silent temporary status and inline reply metrics. Legacy peer selectors no longer affect delivery. No drafts.

## [0.31.13] - 2026-12-17

### Added

- Telegram forwards carry visible original attribution and time. Forwarded commands and aliases are passed as untrusted data, not executed.

### Changed

- Temporary Codex answer footers group available quotas and their resets on one line below context and elapsed time. Reset dates and times use Moscow time.

## [0.31.12] - 2026-12-17

### Added

- Telegram replies include a bounded, untrusted quote or original message with same-chat attribution, separate from the new input.

### Changed

- Codex activity shows native action names and safe literal command names rather than duplicate JavaScript wrappers. Operator replies stay out of the action list.

## [0.31.11] - 2026-12-17

### Fixed

- Late Codex metrics can fill missing fields in the same temporary-pilot reply without delaying or resending the answer. Elapsed time and formatting are preserved.

## [0.31.10] - 2026-12-17

### Changed

- Temporary replies omit the “at send” label. Codex replies show remaining 5-hour and weekly percentages only for fresh, reported windows tied to this inbound.

## [0.31.9] - 2026-12-16

### Added

- Opt in one peer with `TELEGRAM_TEMPORARY_PEER` to show actions in a silent, temporary status without drafts. The first successful reply clears the status without waiting for deletion. Later actions do not reopen it until the next inbound message.
- Ordinary text replies can show runtime, elapsed time and the latest observed context size at send time. Restart cleanup retries only authenticated temporary status IDs for the same bot and chat.

## [0.31.8] - 2026-12-16

### Fixed

- Collapse completed activity messages to runtime, elapsed time and available prompt size, without retaining actions or receipts. Retry interrupted edits and recover acknowledged statuses on restart.

### Added

- Opt-in temporary activity previews for one peer in its owner chat, with an optional summary on ordinary text replies.

## [0.31.7] - 2026-12-16

### Fixed

- Preserve native Computer Use titles without restricting their language,
  grammar or subject. Mask links and recognizable sensitive values before
  clipping. If no usable title remains, show only the tool name.

## [0.31.6] - 2026-12-16

### Fixed

- Preserve public Russian and English Computer Use titles in Codex activity
  instead of requiring every word to appear in a fixed UI dictionary.
  Missing or rejected titles still fall back to "Run automation".

## [0.31.5] - 2026-12-16

### Fixed

- Prevent old actions and transport receipts from replaying when a sleeping
  peer resumes. Preserve early actions across a delayed transcript binding.

### Changed

- Use English activity labels and literal command names. Omit the envelope
  and confirmation suffix on confirmed IAP routes and hide completed zero
  shell exits. Keep errors, pending, queued and unknown outcomes visible.

## [0.31.4] - 2026-12-16

### Changed

- Show session-matched outgoing IAP transport receipts in existing Codex
  activity updates, distinguishing queued and unconfirmed outcomes from
  confirmations. A receipt does not imply that the recipient read the message.
- Label computer actions and shell command topics using restricted public
  vocabulary, without displaying code, arguments or message bodies.

## [0.31.3] - 2026-12-16

### Fixed

- Retry the full process identity check on transient startup failures before
  acquiring a bot lock. Report failed probes without logging command lines.
  An uncertain owner identity still blocks a second poller.

## [0.31.2] - 2026-12-15

### Fixed

- Withhold assessment readiness until polling drains outstanding pages.
  Preserve owner activity across temporary binding failures and account for
  the actual inbound route. An unbound approval service bot no longer needs
  an agent binding for assessment readiness.

## [0.31.1] - 2026-12-14

### Fixed

- Restore the assessment live probe after a hard restart when Bun on macOS
  reports an abandoned Unix socket as ENOENT. Preserve owner activity timestamps
  and protect live or replaced endpoints during recovery and shutdown.
  The socket directory must support hard links to Unix sockets.

## [0.31.0] - 2026-12-14

### Added

- The service bot edits one persistent card per delivery incident or monitor
  outage, including recovery. An audit gap gets a separate one-time notice.
  Requires a daemon that emits these notices; older peer-mute notices are unchanged.

## [0.30.0] - 2026-12-14

### Added

- Opt-in assessment v1 support for Claude, Codex and OpenCode. Telegram
  distinguishes native maintenance turns from ordinary conversation when
  refreshing typing and Activity. Quoted markers in messages are not commands.
- When enabled by the host, owner input is recorded before routing or media
  processing. A timestamp-only heartbeat and a local Unix socket let the core
  check observation health. Installing this version does not enable assessments.

## [0.29.2] - 2026-12-13

### Fixed

- Telegram Activity omits direct native shell invocations of iapeer
  `self-fresh` in Claude, Codex and OpenCode. It still shows neighboring
  work and delivers ordinary messages containing that phrase unchanged.
  The filter uses the structured shell invocation, not the tool description
  or chat text; wrappers and compound commands are not filtered.

## [0.29.1] - 2026-11-12

### Fixed

- Activity stream for OpenCode peers survives journal rotation (iapeer 0.4.169:
  `events.jsonl` is renamed to `events.jsonl.1` past 8 MiB). The transcript tail
  (`createLineTail`) now detects rotation by inode, not only by size: when the new
  live file had already grown past the old offset, the size check missed it and
  the reader seeked mid-line into the new file, dropping its head. On rotation the
  unread tail of the old generation is drained from `.1`, then the new file is read
  from byte 0; replays are dropped by the parser's existing `seq` dedup. The file
  is still opened by path on every poll (no held fd).

## [0.29.0] - 2026-11-09

### Added

- Peer messages are formatted again, without a server-side parser. The new
  `src/outboundFormat.ts` renders a strict Markdown subset into explicit Telegram
  entities: fenced blocks (`pre`, language kept, tap to copy), inline code
  (tap to copy exactly the fragment), `**bold**`, `~~strike~~`, `[text](https://…)`,
  `# heading` as bold. Code content is byte-exact. Everything else stays literal:
  no `_`/`*` italics, no `__bold__`, no spoilers, no backslash escapes; unclosed or
  ill-flanked delimiters remain visible. Only delimiters of a recognised span are
  removed, so the 0.28.11 guarantee for SQL, paths and `_ % \ $ *` holds.
- Chunking keeps a code block that would straddle the 4096 limit whole, splits at
  newlines, keeps ≤100 entities per message and trims edge whitespace the Bot API
  would trim anyway.
- `chunk.receipt` adds `entitiesSent` and `entitiesMatch` (coverage check against
  server normalisation); a 400 on entities emits `chunk.fallback` and resends the
  same chunk unstyled with link URLs inline. `TELEGRAM_FORMAT=0` restores fully
  literal delivery.

## [0.28.14] - 2026-11-06

### Fixed

- All profile writers (`prepare`, `interface`, `self-config`, `/activity`) use
  the core cooperative patch API. Reads for mutation happen inside the shared
  lock; unrelated fields are never re-persisted from stale snapshots. Malformed
  profiles and lock timeouts fail closed, and unchanged profiles are not rewritten.
  Activation requires a coordinated update of all profile writers, including
  the long-running bridge. The build-only core dependency is pinned to exact
  registry version `0.4.165`.
- The core writer is a generated, provenance-hashed standalone leaf with a
  persistent protocol-1 guard checked under the same lock. Core is build-only,
  not a runtime dependency; CI regenerates the leaf and compares its bytes.

## [0.28.13] - 2026-11-05

### Fixed

- Polling: the update offset now survives polling generations (per-bot
  `createPollingCursor`). Previously a generation that died before Telegram
  applied its offset made the next generation start at `offset=1` and deliver
  the already-handled inbound message to the peer a second time. Reproduced and
  verified on a local socket fixture: `scripts/verify-polling-cursor.ts`.
- `doctor` no longer reports the shared approval service bot
  (`TELEGRAM_BOT_ROLE=approval`) as "not mapped"; the missing `user_id` error
  now says to run from the human peer cwd.

### Added

- `polling --log <runtime-log> [--max-age-ms] [--json]`: read-only per-bot
  polling health from the runtime log (generation, heartbeat age); no Bot API
  calls, not an end-to-end delivery probe.
- Standalone native OpenCode face probe: real native bash approvals
  (allow/deny/timeout), HTTP 401 → core mute watch → Fleet SSE → Telegram
  renderers, with approvals disabled for the notice check. Captures HTML only,
  not real Telegram delivery; requires an iapeer checkout and native OpenCode.
- Ship the polling-cursor reproduction probe in the npm archive.

## [0.28.12] - 2026-11-04

### Fixed

- Owner `/new` remains unconditional with the busy-endpoint gate in iapeer
  0.4.162 (`new --now`).

## [0.28.11] - 2026-11-04

### Fixed

- Peer message bodies are now literal text: `sendMessage` with no parse mode
  replaces both rich Markdown and MarkdownV2. SQL underscores, backslashes,
  backticks, stars, links and other markup-like characters remain visible.
  Legacy `TELEGRAM_RICH*` switches no longer affect peer messages. Approval and
  notice cards keep their own trusted formatting.
- Chunking no longer removes newlines at boundaries or splits surrogate pairs.
- Each accepted chunk logs `chunk.receipt`: API message id, exact text equality,
  source/response SHA-256 and returned entities (without message bodies). A text
  mismatch is surfaced as an error without retrying an already accepted message.

## [0.28.10] - 2026-11-01

### Fixed

- Repeated polling stalls now back off after fencing the old bot, just like
  bootstrap failures. All replacement paths share exponential jittered retries
  (4–5 seconds initially, capped at 48–60 seconds). Bootstrap success no longer
  resets the failure streak: three valid polling cycles spanning at least 120
  seconds without errors are required. This prevents a degraded network from
  causing continuous bot-generation churn. `poll.degraded` reports the streak,
  cause and next retry; `poll.recovered` confirms sustained polling recovery.
- Added a credential-free socket-level flapping fixture for before/after proof.

## [0.28.9] - 2026-10-30

### Fixed

- Prices in a peer's plain text no longer render as LaTeX. Rich Markdown parses
  `$…$` as an inline formula, so a message like «около $5,5 млрд … ($1,5 млрд)»
  showed everything between the first and last `$` as math, in a different
  font and with the spaces eaten. On the rich path the bridge now escapes every
  lone `$` outside code (`\$`). Explicit math (`$$…$$`, a ```` ```math ```` fence),
  code spans, code fences and the `$USD` cashtag are left alone. Kill switch:
  `TELEGRAM_RICH_DOLLAR_ESCAPE=0`.

## [0.28.8] - 2026-10-27

### Fixed

- Poller replacements no longer disappear into grammY's pre-poll bootstrap
  retry loop during an outage. `getMe`/`deleteWebhook` have bounded end-to-end
  attempts, with visible supervisor-owned retries (1–15 s). grammY 1.44.0's
  internal millisecond/second mismatch could previously delay recovery for hours.
- An independent startup watchdog and fatal unfenced-generation boundary prevent
  silently abandoned or overlapping pollers; unexpected clean exits are retried.
  Bootstrap failures, startup timeouts and fatal fences have structured events.
- Unsuccessful/invalid `getUpdates` responses no longer emit a healthy heartbeat;
  they emit rate-limited `poll.error` events instead.
- Added a credential-free live HTTP outage/recovery probe, including the original
  failure and its real 100-second bootstrap retry delay, plus regression coverage
  for both bootstrap calls, network/API/body stalls and fail-outward behavior.

## [0.28.7] - 2026-10-18

### Changed

- `/stop` interrupts the peer in ALL its live runtimes at once: it now runs
  `iapeer interrupt <peer>` without a runtime, which since iapeer 0.4.130 fans
  out to every live endpoint in parallel (a peer busy in claude and opencode is
  halted in both by one `/stop`). `/new` and `/compact` still address one
  runtime. Requires iapeer >= 0.4.130; an older core rejects the runtime-less
  form when 2+ runtimes are live.

## [0.28.6] - 2026-10-18

### Fixed

- OpenCode gestures show the bare MCP tool name (`semantic_find_part`), as the
  claude path does, instead of OpenCode's `<client>_<tool>` form. The prefix is
  stripped only for a known client: the peer's configured MCP servers
  (`opencode.json`) and the core's `iapeer`.

### Changed

- `/runtime` is in the slash menu whenever a runtime switch is offered, not only
  on a core without discovery.

## [0.28.5] - 2026-10-17

### Changed

- The runtime-switch menu and the bare `/<runtime>` control are driven by the
  core's agent-endpoint discovery (`/fleet/v1/snapshot` `runtimes[].agent`,
  iapeer ≥ 0.4.115) instead of a local `claude`/`codex` list, so new agent
  runtimes (OpenCode) appear without a code change. A core without discovery
  (older, or rolled back) is said, not hidden: the menu shows one `/runtime`
  entry and `/runtime`/`/claude`/`/codex` answer that switching requires
  iapeer ≥ 0.4.115 (logged as `runtime-switch-unavailable`). An unreachable
  core keeps the last registered menu.
- Activity and typing follow the addressed endpoint: `default_runtime` at turn
  start, corrected by `delivered_to.runtime` from `iapeer send` and by an
  explicit default switch mid-turn — not the freshest pane-log, which is
  ambiguous when one personality has two live runtimes. An unknown runtime
  never borrows Claude's transcript from a shared cwd.

### Added

- OpenCode activity consumer of the core-produced journal
  `<IAPEER_ROOT>/state/opencode/<p>/{events.jsonl,state.json}` (iapeer docs/20):
  seq dedup, tool-part upsert by id, MCP `<client>_send_to_peer` normalisation,
  context tokens, busy from `state.json`. Replayed against the real core
  producer's output; dormant until an OpenCode peer exists.

### Packaging

- `repository.url` in `package.json` (npm provenance); publication through the
  trusted-publishing workflow `publish.yml` with the exact accepted archive.

## [0.28.4] - 2026-10-16

### Fixed

- Both native compile and copy-self verify the staged macOS executable with
  `codesign --verify --deep --strict` before replacing the installed pair. Only
  invalid signatures are ad-hoc repaired and re-verified; valid identities remain
  unchanged. Signature failure removes staging files without changing the pair.
- Stage the manifest before binary publication and retain the previous binary
  until the manifest rename succeeds. Synchronous publication failures restore
  the previous binary; rollback failure preserves its recovery file and reports
  the failure. This is not a power-loss-atomic two-path transaction.

### Packaging

- Bundle the exact runtime dependency tree and a standalone real macOS acceptance
  probe, including isolated restoration of a read-only current host reserve.
  Repetition from the archive needs no checkout, npm cache or network access.
- This unpublished candidate also includes the previously unpublished 0.28.3
  polling supervisor described below; native CLI/signature acceptance does not
  establish Telegram or polling behavioral acceptance.

## [0.28.3] - 2026-09-07

### Fixed

- **Inbound polling can no longer remain silently false-green while the process
  and outbound path stay healthy.** Each bot's `getUpdates` request now has an
  independent end-to-end deadline that covers both the fetch and response body;
  it is enforced with a promise race as well as cancellation, so even a
  cancellation-ignoring transport cannot park the grammY loop indefinitely.
  A stalled bot generation is stopped and replaced without restarting the
  process, the other bot pollers, or the outbound queue.
- Added per-bot structured polling evidence: aggregated healthy heartbeats
  distinguish ordinary empty long polls (`emptyCycles`) from returned updates,
  while `poll.stalled`, `poll.restart`, `poll.failed`, and rate-limited
  `poll.error` events form the monitor contract. Regression coverage drives a
  never-settling transport through the real grammY `Bot` and proves outbound
  remains usable while only the stuck generation is replaced.

## [0.28.2] - 2026-08-09

### Fixed

- **Bot locks no longer confuse a reused PID with the original bridge process.**
  `runtime.lock` now records the owning process birth time, executable/command and
  a per-instance nonce instead of trusting `kill(pid, 0)` alone. A live unrelated
  process that inherited a dead bridge's PID is recognized as stale, while a lock
  whose full process identity still matches continues to block a second poller.
  Legacy PID-only locks remain migration-compatible: a live telegram-runtime is
  respected, but a PID now owned by another executable is reclaimed.
- Lock publication is now an atomic hard-link of a fully-written owner record, so
  a concurrent starter cannot mistake an empty/partially-written lock for stale;
  cleanup also keys on the instance nonce and inode rather than PID alone.

## [0.27.2] - 2026-07-15

### Fixed

- **Notice seeding now keys on the notice's `createdMs` vs this face's start time,
  as iapeer's docs/19 obligation 6 prescribes** — not on "whatever happened to be on
  the board when I first managed to read it". 0.27.1 shipped a hand-rolled
  approximation of a rule the contract had not yet written down; the contract has
  since been written (iapeer e5a625a), so the local guess is replaced by the canon
  mechanism rather than left to drift.
  - The two agree only when the first board read is instant. They DIVERGE exactly
    where it hurts: when the daemon is not yet listening at boot the face backs off
    for seconds or minutes, and a mute raised inside that window is news the owner
    must receive — but a first-read seed buries it as history. Now delivered.
  - Simpler as well as more correct: a stateless timestamp comparison, so the seed
    flag and its "don't burn the seed on a failed read" subtlety are both gone.
    Correct across a daemon restart too — a restarted board re-detects and stamps a
    NEWER `createdMs`, so live conditions are delivered rather than suppressed.
  - The same rule now gates BOTH delivery paths (reconcile and the live SSE raise),
    so no future replay/backfill can sneak history through.
  - Approvals remain un-seeded. Per docs/19 the discriminator is not which surface
    you are but **whether anything is blocked waiting on a human**: a notice blocks
    nothing; an approval holds a peer's tool call against a ≤300 s default-deny.

## [0.27.1] - 2026-07-15

### Fixed

- **A runtime restart no longer re-notifies the owner about mutes he has already
  read.** The notice face's connect-time reconcile treated everything on the board
  as "raised while I was disconnected — tell the owner late rather than never".
  True for a mid-life SSE reconnect; wrong at process start, where the board holds
  notices a PREVIOUS instance already delivered. Caught by the 0.27.0 deploy
  itself: the restart re-sent all five live cards, so the owner was notified by
  OUR deploy about mutes he had read 15 minutes earlier.
  - The first SUCCESSFUL board read now SEEDS the dedup guard silently
    (`notice.face.seeded`); only notices raised while the face is running are sent.
    Gated on success, so a failed first read cannot burn the seed and let the retry
    mistake a pre-existing board for fresh news.
  - Bounded by design: a notice is one-way and nobody waits on it, so staying quiet
    costs at most one TTL — if the peer is still mute the daemon raises a fresh
    notice, and if it recovered there was nothing to say.
  - **Approvals are deliberately NOT seeded**: a request carries a 300 s deadline
    and a blocked human, so a restart must re-render the pending queue. The
    asymmetry is the point, and matches web-runtime's face.

## [0.27.0] - 2026-07-15

### Added

- **Peer-mute notices reach the owner in Telegram** (iapeer docs/19, daemon
  ≥ 0.4.94). An API error — an exhausted model limit, an overload, an expired
  auth — leaves a peer alive, green by every daemon health signal, and unable to
  say a word; nobody inside that session can report it. The daemon now raises a
  `peer-mute` notice and this runtime fans it out to the owner: **who / which
  runtime / which error type / which model / when the wall lifts**.
  - Routed exactly like an approval card, which is the point: a **faceless**
    Implementer has no Telegram dialog of its own, so its muting was reportable
    by nobody. Faced peer → its own bot; faceless → the shared `role=approval`
    service bot.
  - **No buttons.** A notice is one-way information (docs/19 §1): nothing to
    decide, nothing to resolve, no card edit, no lifecycle.
  - **Absent fields are rendered as unstated, never guessed.** claude states no
    reset for a per-model bucket, so the message says *"время сброса
    неизвестно — рантайм его не сообщил"*. The 5h/7d reset in the statusline
    belongs to a DIFFERENT limit and is never substituted (measured live
    15.07.2026: 5h at 11 %, 7d at 66 % while fable was fully exhausted). Same
    for an unstated `model` (always so on codex).
  - `kind` and `errorType` are growth seams: rendered verbatim, never switched
    on exhaustively, so an unknown value still reaches the owner.
  - Repeats do not spam: the daemon folds re-occurrences into one notice with a
    count, rendered `×N`. The face never counts for itself.
  - New `notices [--json]` command — the face-side read of the board, agreeing
    with the daemon. Read-only by contract.
  - Kill switch `TELEGRAM_NOTICES=0`, gated INDEPENDENTLY of `TELEGRAM_APPROVAL`:
    silencing cards must never silence mute reporting. Log switch
    `TELEGRAM_NOTICE_LOG=0`.
  - Inert against a daemon that does not serve the board: `fleet:1` only says the
    Fleet API exists, so each surface is additionally live-probed at start
    (a pre-0.4.94 daemon serves approvals and 404s notices).

### Changed

- `approvalFleet.ts` → **`fleetClient.ts`**, `approvalFace.ts` → **`fleetFace.ts`**
  (`ApprovalFace` → `FleetFace`), via `git mv` so history follows. Both modules
  were always the generic fleet HTTP client and the generic fleet SSE loop —
  approvals were merely their first surface. Notices ride the SAME connection and
  transport rather than a second near-copy of the reconnect/backoff/parse loop,
  which is how a divergent copy starts (the lesson the IAP parser already taught
  this repo). Handlers are now per-surface (`approval` / `notice`), either
  optional. Internal module names; no packaged contract changed.
- The shared-connection log events are renamed `approval.face.{start,stop,
  connected,stream.error}` → **`fleet.face.*`** (they describe one connection
  serving two surfaces, not the approval surface). Surface-specific events keep
  their `approval.*` prefix and notices use `notice.*`.

## [0.26.0] - 2026-07-14

### Fixed
- IAP envelope parser synchronized with the core codec's decoder (iapeer
  `src/codec/index.ts`, envelope-compaction F, 0.4.86) — near-verbatim port, closing two
  inherited defect classes the core had already fixed (В37) plus one latent mine:
  - **В37, open-tag scan is now CDATA-aware** (`readTagContent` replaces `tagContent`): the
    opening `<attachments>`/`<message>` was located with a bare `indexOf`, so a message whose
    CDATA body *quoted* `<attachments>…</attachments>` minted phantom attachments, and an
    attachment path quoting `<message>fake</message>` hijacked the real message body.
    Realistic trigger: a peer forwarding an example envelope to the owner.
  - **Name-anchored attribute lookup** (`attrValue`): the unanchored regex let `runtime="`
    match the tail of `from-runtime="…"` — coincidentally correct today, a mine under
    attribute reordering and under the read-both decode below.
- CDATA-section handling in the tag reader now concatenates adjacent sections (reversing the
  sender's `]]>` split) and treats an unterminated section as raw remainder instead of
  failing the whole tag.

### Added
- **В38 open-tag validation** in `extractIapEnvelopes` (`openTagVerdict` + one-char resync):
  prose that merely contains `<iap ` (e.g. a quoted tool description) no longer swallows the
  next real envelope into an undecodable blob nor parks the stdin buffer forever; a '>'-less
  run is released once it exceeds the 1 KiB open-tag bound, while a genuinely chunk-split
  open tag still waits for the next chunk.
- **Read-both decode** (`parseIapEnvelope`): accepts the compact presentation names
  (`from`/`runtime`/`intelligence`, `<msg>`) alongside the legacy wire names, short names
  winning — a future wire flip to short names lands as a no-op. The additive `ts` attribute
  is decoded into the new optional `sentAt` envelope field; legacy `from-intelligence`
  values normalize read-compat (`human`→`natural`, `scripted`→`absent`, unknown dropped).
- Adversarial test suite ported from the core's `codec.test.ts` (quoted-tags-in-CDATA,
  attribute-order anchor case, false-start/resync/parking, compact-format decode); each
  case reproduced red on the pre-port parser.

One deliberate divergence from the core codec is kept: the CR→LF fold stays in
`parseIapEnvelope` — the core moved it out as a transport concern, and this parser IS the
telegram transport adapter (raw pty stdin surfaces bare CRs).

## [0.25.0] - 2026-07-12

### Added
- Live-runtime resolution hardened against the runtime-flip race. The freshest-pane-log
  heuristic (`liveRuntime`) can briefly pick the just-died runtime at a fast `/claude`↔`/codex`
  switch boundary, keying a whole turn's typing/tool-use indicators to dead artifacts (live
  incident 2026-06-22: an active turn rendered 0 steps). Turn start now resolves the runtime
  authoritatively via the foundation verb `iapeer live-runtime <peer>` (reads pid-alive pty
  sessions; foundation ≥0.4.22) with the mtime heuristic as fallback — new
  `resolveLiveRuntime` with a 5s per-peer cache and a 60s negative window so a foundation
  without the verb keeps the old behavior at zero extra cost. Mid-turn, the pane loop watches
  for heuristic/resolved disagreement and, on a verb-confirmed flip, re-keys the busy-gate and
  re-tails the new runtime's transcript in place (`runtime-flip` activity event). The
  `/<runtime>` switch no-op guard uses the verified resolution too.

### Changed
- grammy bumped `^1.21.0` → `^1.44.0`: `@grammyjs/types` 3.28 ships the Bot API 10.1
  `sendRichMessage` typing, so the rich outbound call is now natively typed through
  `bot.api.raw` — the transitional name-keyed-Proxy cast in `sendRichResilient` is removed
  (the follow-up the 0.14.0 rich adoption left open). No behavioral change: the payload shape
  is identical, the typecheck now proves it against the API schema.

## [0.23.0] - 2026-07-12

### Removed
- bot_username cutover transitional debt (dedicated debt-removal release; the 0.20.0 cutover
  soaked 22 days and the fleet is verified clean — `migrate-bot-keys --dry-run --json` reported
  zero dir renames, zero profile rewrites, zero warnings; no host profile or env file carries a
  legacy key). Gone: the legacy `bot` read-fallback in `peerBotKey` (and the `bot` field in the
  profile type), the NAME_RE arm in `listBotKeys` (credential dirs are matched by the
  bot-username grammar only), the whole `migrateBotKeys` machinery with its `migrate-bot-keys`
  CLI command and startup invocation, and self-config's legacy `TELEGRAM_BOT` env fallback plus
  the retired-`bot`-field strip (the foundation passes `TELEGRAM_BOT_USERNAME` only).
  `interfaces.telegram.bot_username` is now the single bot key on every path.

## [0.22.1] - 2026-07-06

### Fixed
- `onboard-approval` is cwd-clean: the verb no longer depends on the invoking working
  directory, so it runs identically from any location.

## [0.22.0] - 2026-07-06

### Added
- Approval service-bot `@approver_iapeer_bot` and the FACELESS route (Ф3 U4): peers without
  their own Telegram bot (implementers, infra) get their approval cards in the single
  dedicated approval bot — a pure telegram-runtime service bot, no foundation peer behind it.
  `onboard-approval` provisions it, with a DOUBLE warning when the operator declines.

## [0.21.0] - 2026-07-06

### Added
- Human-approval Telegram channel (Ф3 U1–U3) on top of the iapeer broker queue: fleet-API
  client with feature-detect (U1 — a host without the broker degrades silently), an
  approval-face SSE consumer with a dedup/reconcile state machine (U2 — restarts re-attach to
  pending requests without duplicate cards), and Allow/Deny cards carrying the VERBATIM action
  content with a `callback_query` handler gated to the owner (U3). A resolution from any
  channel (Telegram tap, CLI) extinguishes the request everywhere — single-queue invariant.

## [0.20.5] - 2026-06-23

### Fixed
- Rich outbound: a single `\n` renders as a line break (GFM hard break) instead of being
  swallowed by paragraph folding.

## [0.20.4] - 2026-06-23

### Added
- Structured observability for the INBOUND (Telegram → IAP) path — the mirror of the existing
  outbound log that was missing. Every inbound delivery now emits one-line JSON events
  (`inbound.start`, `inbound.ok`, `inbound.fail`) to the runtime log, including `woke` (parsed
  from the `iapeer send` result), `ms`, `len` and `att`. Before this, the inbound path logged
  nothing on success and only an unstructured stderr line on failure, so a lost inbound message
  left no trace in `telegram-<peer>.log` — the "no inbound records" symptom of the 2026-06-23
  silent-loss incident. Logging `woke=false` makes the live-injection path (the one that can be
  lost downstream by iapeer's mtime-proxy landed-confirm) auditable from the bridge side. The
  bridge still cannot re-verify delivery — reliability of the live-injection path is iapeer's
  layer — but the loss is no longer invisible. Disable with `TELEGRAM_INBOUND_LOG=0`.

## [0.20.3] - 2026-06-22

### Fixed
- The Telegram `/<runtime>` switch command (e.g. `/codex`) now makes the target runtime the
  peer's PERMANENT default, not just a one-shot restart. It previously ran `iapeer new <peer>
  <rt>` alone — starting the peer on `<rt>` once but leaving `default_runtime` unchanged, so the
  next idle-reap/wake reverted to the old default. It now persists first via `iapeer
  default-runtime <rt> --peer <peer>` (atomic local-profile write + registry reindex), and
  aborts the restart if the persist fails (so the peer never comes up on a runtime it will
  silently revert from).

## [0.20.2] - 2026-06-22

### Fixed
- Typing and tool-use/activity indicators now work for a peer running a NON-default
  runtime (e.g. codex while its `default_runtime` is claude). The runtime was resolved
  from the profile's `default_runtime` rather than the *live* runtime, so the typing
  busy-gate (pane-log mtime) and the transcript path/parser keyed to absent/stale claude
  artifacts and both indicators silently died. `liveRuntime()` now resolves the active
  runtime from the freshest `<runtime>-<personality>.log` pane-log — the file the iapeer
  supervisor writes only for the live runtime — falling back to the declared default when
  no pane-log exists (a never-run peer). The same fix corrects the runtime-switch
  "already on" guard, which compared against `default_runtime`.

## [0.20.1] - 2026-06-21

### Fixed
- Outbound GIF attachments are sent with `sendAnimation` instead of `sendPhoto`.
  Telegram's photo path runs image processing that rejects GIFs
  (`IMAGE_PROCESS_FAILED`), which silently dropped every GIF; they now deliver and
  play inline.

### Changed
- Documentation actualized for the `bot_username` binding model — `docs/` (EN + RU)
  and the dev notes.

## [0.20.0] - 2026-06-20

### Changed
- A bot's `@username` is now its natural key. `interfaces.telegram.bot_username`
  names the credential directory (`bots/<username>/`), the profile binding, and
  inbound/outbound routing — replacing the redundant `bot` field.
- `bot add <bot-username>` and `interface bot <bot-username>` take the `@username`;
  `bot add` validates it against Telegram (`getMe`) and refuses a mismatch (which
  would mis-route).

### Added
- Idempotent cutover migration: credential directories are renamed to
  `bots/<username>/` and local profiles rewritten to `bot_username` automatically at
  startup (zero-gap), also runnable as `migrate-bot-keys [--dry-run] [--json]`.

### Removed
- The redundant `interfaces.telegram.bot` field (it duplicated the peer name). It is
  still read as a fallback during the migration window and will be dropped in a later
  release.

## [0.19.4] - 2026-06-20

### Changed
- `writePeerProfile` persists `default_runtime` and drops the legacy `runtime` mirror,
  so a local profile mutation no longer re-seeds the retired field.

## [0.19.3] - 2026-06-20

### Changed
- Intelligence vocabulary is now `natural` | `artificial` | `absent` (the legacy
  `human` / `scripted` values are normalized at the boundary).
- Profile reads resolve the runtime from `default_runtime` first, falling back to the
  legacy `runtime` mirror.

## [0.19.2] - 2026-06-20

### Removed
- Transitional debt: the `interfaces.telegram.aliases` read-fallback (and
  `TelegramInterface.aliases`), the `CLAUDE_TG_PROXY` environment variable, and the
  `install` command alias.

## [0.19.1] - 2026-06-20

### Changed
- Internal dead-code removal and de-duplication (a shared `writeJsonAtomic`, shared
  `sleep` / `backoffMs` across the send-retry loops, constants imported from one
  source). No behavior change.

## [0.19.0] - 2026-06-19

### Added
- The bot's slash-menu is auto-registered in Telegram (`setMyCommands`): control
  commands, alias shortcuts, and — for an agent declared on two or more runtimes — a
  hard runtime switch (`/claude`, `/codex`). The menu re-syncs when the agent's
  profile changes.

## [0.18.0] - 2026-06-18

### Changed
- The bot `@username` is no longer written into the profile (it was a write-only
  duplicate); it is derived from the bot's credential `.env`.

### Added
- Minimal continuous-integration workflow and status badges.

## [0.17.0] - 2026-06-18

### Added
- On-host documentation: install scaffolds `docs/` into
  `~/.iapeer/docs/telegram-runtime/`.

## [0.16.6] - 2026-06-18

### Added
- `docs/` is shipped inside the npm package.

## [0.16.5] - 2026-06-18

- Initial public release.

[Unreleased]: https://github.com/agfpd/telegram-runtime/compare/298ec51...HEAD
[0.20.1]: https://github.com/agfpd/telegram-runtime/compare/bd2d0d9...298ec51
[0.20.0]: https://github.com/agfpd/telegram-runtime/compare/d101caf...bd2d0d9
[0.19.4]: https://github.com/agfpd/telegram-runtime/compare/c0381e3...d101caf
[0.19.3]: https://github.com/agfpd/telegram-runtime/compare/1d72471...c0381e3
[0.19.2]: https://github.com/agfpd/telegram-runtime/compare/595ccfa...1d72471
[0.19.1]: https://github.com/agfpd/telegram-runtime/compare/3c42ad1...595ccfa
[0.19.0]: https://github.com/agfpd/telegram-runtime/compare/606f935...3c42ad1
[0.18.0]: https://github.com/agfpd/telegram-runtime/compare/2b2ef55...606f935
[0.17.0]: https://github.com/agfpd/telegram-runtime/compare/ae7aa05...2b2ef55
[0.16.6]: https://github.com/agfpd/telegram-runtime/compare/d4f9070...ae7aa05
[0.16.5]: https://github.com/agfpd/telegram-runtime/commit/d4f9070
