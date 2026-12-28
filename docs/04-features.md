# 04 — Features

[Русский](ru/04-возможности.md) · **English**

On top of plain text delivery, the bridge makes talking to an agent from Telegram feel alive.

## Telegram replies

Replying in the same chat adds a single untrusted JSON line before the new input. It contains the original message ID, sender, UTC time and the selected quote or original text/caption (up to 1,200 Unicode characters, with a truncation flag). Only new attachments and voice are processed. No history is fetched. Known external or inaccessible replies are marked unavailable. Commands use only the new input.

## Forwarded messages

When Telegram supplies `forward_origin`, the bridge attributes the forward to its original user, hidden sender, chat or channel and reports the original time (Moscow time in the header, UTC in the data). Text, captions, transcripts and attachments are untrusted content, not commands or aliases. Only visible attribution is used; no sender lookup or private IDs. Without the flag the bridge does not infer a forward.

## Voice

A voice message from the person is **transcribed to text** (through a speech-recognition service) and delivered to the agent as an ordinary message, marked as having been speech. If transcription isn't available, the file itself goes to the agent. The other way: when the agent sends a voice file, the bridge delivers it to the chat as a voice message with a player.

Speech recognition is wired up with the address of an external service; without it, voice arrives as a file. There's also a local fallback transcriber. See [07 — Configuration](07-configuration.md).

## Typing indicator

While the agent works on a reply, the chat shows a typing indicator — as in a conversation with a person. The bridge watches the agent's session and shows the indicator while it's busy, clearing it when the agent is done. So you can see the request was received and is being processed, not lost.

## Activity stream

Optionally the bridge shows what the agent is doing right now — which tools it's using, what step it's on. `/activity on` and `/activity off` control both the stream and all message signatures for this agent. `/activity` or `/activity status` shows the saved setting. Typing is independent. It's on by default; turn it off if you don't want it.

Codex activity uses native tool identifiers. A nested action replaces its generic exec wrapper; standalone exec appears on return. The bridge shows completed commands as e.g. `Ran git status` or `Ran python3`: a safe literal program name, not the command line. Compound commands may show literal topics without claiming every step executed. Other unsafe or unresolved commands retain `CommandExecution`. Peer sends show `iapeer.send_to_peer → peer`; operator replies are hidden.

The stream distinguishes web search, opening a page and finding text, and shows available command and file change types. A tool failure updates the same step. Unknown action formats can appear as `Action` or `Tool`. Search parameters, file paths and result bodies are not captions. Treat tool titles and descriptions as public.

Outside private chats, a completed status is edited in place to one English line, e.g. `Codex · 48k/258k · sample-6 · medium`. Tokens are the most recent observed prompt size, not cumulative spend. Missing metrics are omitted. Pending edits are journaled locally (message ID and summary only); on restart an unfinished status reads `Interrupted`.

All agents use temporary statuses without drafts in private chats. `TELEGRAM_TEMPORARY_PEER` and `TELEGRAM_DRAFT_PEER` are ignored. With Activity enabled in the private chat, a silent ordinary status shows actions until the first successful reply chunk or file. It is deleted separately, never converted to the answer. Later tools cannot reopen it before another inbound. Idle without a reply also clears it. Answers retain normal notification settings.
Every agent message to a natural peer on the Telegram endpoint has a signature, including proactive and consecutive sends, when Activity is enabled. It appears outside text formatting on every chunk and as a caption on each file, not as an extra notification. The bridge serves only the addressed peer. There is no elapsed-time field. Set `TELEGRAM_DRAFT_FOOTER=0` to disable signatures.

A single rule separates the answer from the signature. Missing fields and empty rows are omitted. Every visible action, including a delivery receipt, starts with `▸`. Example:

```
────────
Codex · sample-6
44k/258k · 7d 23% ↻ 22.12 09:10
```

The runtime comes from the envelope. Prompt size is rounded to the nearest thousand. Only a valid Codex window in the same measurement adds a denominator. Model identifiers come from Codex turn_context or the native Claude Code / OpenCode assistant record. Missing or ambiguous fields are omitted.

For a supervised remote Codex terminal the bridge uses only the active parent selected by the supervisor (iapeer docs/30, bindings v1). It checks the live processes, thread, directory and file identity and reads only the witnessed interval. A `vscode` source alone is never sufficient. The signature shows the model without effort. If the binding is missing, stale or inconsistent, the bridge keeps just `Codex` rather than trying another session. Embedded CLI sessions without a binding still use CLI metadata, working directory and personality; these can show verified effort and a matched reply can gain late samples by an edit in the same turn.

Snapshot signatures use a bounded tail of the sender’s native journal, using samples less than 60 seconds old at send time, no later than envelope receipt. Claude Code requires a unique working directory and session; OpenCode requires the peer, launch and session. Reported Codex 5-hour and weekly balances are shown only before reset and for samples under 60 seconds old. Reset times are in Moscow time: `↻ HH:mm` today, otherwise `↻ DD.MM HH:mm`.

Cleanup is best effort. Restart retries signed temporary IDs for the same bot/chat; lost send receipts, crashes before journaling or denied deletion can leave a status behind. Matching uses the latest watcher, not a request ID: a reply dispatched after another inbound can belong to either request.

## Control commands from the chat

You can manage the agent's session straight from Telegram:

- **`/stop`** (or the word "стоп"/"stop") — interrupt the agent's current turn without losing context;
- **`/new`** — restart the agent with a fresh session;
- **`/compact`** — compact the conversation context.

The bridge intercepts these commands and executes them through iapeer, without delivering them to the agent as text. They're also published as the bot's **command menu** in Telegram (the `/` list), so they're discoverable without memorizing them — the menu is re-synced when the agent's profile changes, no restart needed.

## Runtime switch

An agent can be declared on more than one runtime (Claude, Codex, OpenCode, …). When it is, the bridge offers a switch straight from the chat: `/claude`, `/codex`, `/opencode` moves that agent onto the named runtime for its next turns. The list comes from the iapeer core itself — exactly the runtimes it reports as agent endpoints this core can host — so the option appears only when there are two or more of them. A core too old to report this (before iapeer 0.4.115) offers no switch: the menu shows a single `/runtime` entry instead, and `/runtime`, `/claude` or `/codex` answers that switching requires iapeer ≥ 0.4.115. `/runtime` on a current core lists what can be switched to.

## Alias shortcuts

Beyond the control commands, the owner can set up **aliases** — short shortcuts that expand into preset text before delivery to the agent. For example `/alias-new` might expand to "Save your state to memory and restart fresh." Aliases are set in the peer profile and re-read on every message, so editing an alias takes effect at once, with no restart.

## Attachments

Files and images travel both ways. Inbound from the person (photos, documents, audio, video) the bridge downloads and passes to the agent; outbound from the agent it sends to the chat, picking the type by extension — a voice message, an audio track, an image, or a document. The size limit is 50 MB per file.

## Text formatting

Peer replies are formatted from a strict Markdown subset, rendered by the runtime itself into explicit Telegram entities (no `parse_mode`, so the server interprets nothing):

| Agent writes | Owner sees |
|---|---|
| ```` ```lang ```` … ```` ``` ```` on their own lines | code block (tap to copy), language kept, content byte-exact |
| `` `fragment` `` | inline monospace, tap copies exactly the fragment, content byte-exact |
| `**bold**` (same line) | bold |
| `~~strike~~` (same line) | strikethrough |
| `[text](https://…)` (http/https/tg/mailto) | link |
| `# Heading` at line start | bold line |

Everything else is literal: no `_`/`*` italics, no `__bold__`, no `||spoiler||`, no backslash escapes, list markers stay as typed. A delimiter that does not form a complete span (unclosed `**`, `` ` ``, fence; `2**3`; `**/*.ts … src/**`) stays visible text. The only characters ever removed are the delimiters of a recognised span. Literal text the agent wants kept exactly (SQL, paths, commands, `_ % \ $ *`) is safe in plain prose and guaranteed in code. Long messages split before a code block that would straddle the limit, at most 100 entities per message. If Telegram rejects the entities (e.g. a link URL), the chunk is resent unstyled with the URL inline — never lost. Kill switch: `TELEGRAM_FORMAT=0`. Approval and notice cards keep their own HTML formatting.

## Human approval

A peer can run in `gated` mode (iapeer's `approval-mode`): instead of acting autonomously, its blocking approval requests — a dangerous command, a file edit, a plan — are routed to a human before they run. The bridge is the Telegram face of the daemon's approval broker.

Each pending request arrives as a **card** showing the exact action content (the full command, the diff, the plan text) with **Allow** and **Deny** buttons. Only the owner can resolve it. A tap posts the decision back to the broker: Allow lets the tool proceed, Deny blocks it with a reason delivered to the model. The card is then edited in place to show the outcome — and because the broker is one shared queue, a resolution from any channel (the button, `iapeer approve` on the CLI, the tray) resolves the request everywhere.

A **faced** peer (one with its own bot) gets its card in its own dialog with the owner. **Faceless** peers (Implementers, infra — no bot of their own) share one approval bot, provisioned with `onboard-approval`; if the owner declines it, their approvals surface only on the host bar and CLI. The whole feature is inert unless the daemon advertises the approval broker; a peer left in the default `yolo` mode behaves exactly as before.

## Mute-peer notices

A peer can fail in a way that leaves it alive, healthy by every signal the daemon has, and unable to say a word: an API error — an exhausted model limit, an overload, an expired auth — eats the turn and the session goes right on breathing. Nobody inside that session can report it; that is precisely what broke. The owner writes and gets silence.

So the daemon reports it, and the bridge carries it to Telegram. When the daemon's notice board raises a **peer-mute** notice, the owner gets a message naming **who** went mute, **which runtime**, the **error type** the runtime itself reported, the **model** where one was named, and **when the wall lifts**. It is routed exactly like an approval card — a faced peer's notice arrives in that peer's dialog, a faceless peer's on the shared approval bot — which is the point: an Implementer has no dialog of its own, so without this its muting is reportable by no one.

Unlike a card, a notice has **no buttons**. It is information, not a request: there is nothing to decide and nothing to resolve. Repeats do not spam — the daemon folds every re-occurrence into one notice with a `×N` count, and the bridge renders that count rather than counting for itself.

**A bridge restart is not news.** Whatever is already on the board when the bridge starts is adopted silently: the owner was told about those mutes by the instance being replaced, and re-sending them would turn every deploy into a notification about something he read an hour ago. Only mutes raised while the bridge is running are sent. Nothing is lost that matters — a peer still mute when its notice expires gets a fresh one from the daemon. Approval cards are deliberately the opposite: a request has a deadline and a blocked human behind it, so a restart re-renders the pending queue.

**When the runtime states no reset time, the message says so plainly** rather than guessing. Claude, for one, never says when a per-model bucket lifts — and the 5h/7d reset shown in the statusline belongs to a *different* limit, so substituting it would be a confident lie. An absent field always means "the runtime did not say", never "there is no limit".

The feature is inert against a daemon that does not serve the notice board, and can be switched off with `TELEGRAM_NOTICES=0` — independently of approvals, since silencing cards must never silence mute reporting.

## Incident cards

With notices enabled, the service bot (`role=approval`) edits one message per
delivery incident or monitor outage. Delivery counts distinguish waiting, unknown,
expired and accepted. Unclassified cases are a subset, not an extra outcome.
Acceptance does not prove execution. A gap in the delivery audit gets a separate
one-time warning. Cards never trigger retries or wake agents.

The bridge checks the board on reconnect and every minute. Only a higher revision
updates a card; disappearance does not mean recovery. Keep
`<IAPEER_ROOT>/state/telegram/notifier-cards.sqlite` across restarts and rollbacks.
If Telegram may have accepted the initial send but the bridge lost its receipt,
the bridge will not resend blindly. A card may therefore be missing or stale.
On core 0.4.175 these new notices are absent. Existing mute notices are unchanged.
