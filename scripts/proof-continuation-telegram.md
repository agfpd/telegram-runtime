# Isolated Telegram session-continuity proof

This stand exercises both flags with the real Telegram CLI, Bot API client
(grammY), candidate iapeer CLI/daemon, PTY supervisor and a real Claude Code or
Codex TUI. It never uses the live bridge, owner or tokens. The Telegram source
is a clean snapshot so unrelated in-progress ingress changes cannot affect
the result.

## Reproduce (macOS, Bash)

From the Telegram repository, with Bun, Claude Code and Codex on PATH and the
iapeer repository next to it:

```bash
set -euo pipefail
scratch=$(mktemp -d /tmp/tgcontinuity.XXXXXX)
trap 'rm -rf "$scratch"' EXIT
mkdir "$scratch/core" "$scratch/telegram"
git -C ../iapeer archive f0e76e78d2f06a7ab1eaf4d8dc8bd31c731d4c14 | tar -xf - -C "$scratch/core"
git archive 428f0633094c4f38fa7468b1dac415c4de847783 | tar -xf - -C "$scratch/telegram"
# Install only the lockfile dependencies. This setup step can access the package registry.
(cd "$scratch/core" && bun install --frozen-lockfile --ignore-scripts &&
  bun build --compile src/cli/index.ts --outfile "$scratch/iapeer")
codesign --force --sign - "$scratch/iapeer"
(cd "$scratch/telegram" && bun install --frozen-lockfile --ignore-scripts &&
  bun test && ./node_modules/.bin/tsc --noEmit)
artifacts=$(mktemp -d /tmp/telegram-continuity-evidence.XXXXXX)
for rt in codex claude; do
  for activity in 0 1; do
    PROOF_TELEGRAM_ACTIVITY=$activity bun scripts/proof-continuation-telegram.ts \
      "$scratch/core" "$scratch/iapeer" "$scratch/telegram/src/cli.ts" \
      "$rt" "$(command -v "$rt")" "$artifacts"
  done
done
printf 'Evidence: %s\n' "$artifacts"
```

The proof uses an isolated HOME, IAPEER_ROOT, socket/port, profiles and
supervisor namespace. The normal Telegram runtime is supervised in a PTY,
registered as the synthetic owner and receives outbound envelopes on stdin.
Its fetch preload accepts **only** the synthetic Bot API/file route and
forwards those requests to a loopback fake. It does not fake IAP send,
the subprocess, update handlers, envelope parser, bot locks, queues or
formatter. The native TUI and its descendants are restricted to loopback
TCP and Unix sockets by Seatbelt; model responses come from a deterministic
loopback server. Approval and notice boards are out of scope and disabled.
Typing stays enabled. Background production services are not used by the stand.

## Assertions

- The fake polls return three unique updates once: warm-up, an ordinary
  question with a document, and the first question after parking. The bridge
  ACKs each by advancing the polling offset. The bridge and core logs show
  three accepted ingress operations, respectively cold/live/cold.
- The native tool invokes `self-fresh --message`. The real daemon records
  the original Telegram caller, text and one recipient-owned attachment.
  Exactly one native input in generation 2 begins with the continuation
  header. Its quoted IAP envelope stays inside that same input. It does not
  replay the original or include the launch seed. The new native tool reads
  and validates the real original snapshot before addressing its one answer
  to the caller/runtime from that snapshot.
- For the quiet-window test, the driver calls the real `self-fresh
  --on-next-input` CLI with the known current supervised identity and hosting
  token (same ABI as a shell in that session). The real core rejects a
  core-origin maintenance input; for three seconds of live, empty Bot API
  polls no host, wake, new native input, new chat message or stopped flag
  appears. After exactly one work update, generation 3 gets it first and
  alone, without the launch seed; one reply follows.
- Both substantive replies go to the original synthetic bot/chat. With
  Activity off, these are the only chat writes. With Activity on, additional
  sends/edits must match the bridge's successful Activity writes; there is no
  separate restart banner. Ordinary tool/turn Activity may **still be visible**
  on the original human turn; this is not a claim that the default Activity
  configuration renders a chat with just two messages.

The test writes selected native text carriers, Bot API calls, bridge ingress,
core delivery and lifecycle action sequence, plus versions and binary/CLI
hashes. It discards temporary state and does not retain full transcripts.
The fixture does not establish model judgement, reconnect/replay or
close-window races, other media or runtimes, or behavior of an unmerged
owner-ingress branch. A separately authorized Telegram bot/chat is required
to observe genuine Telegram API receipt/offset semantics, client-visible
rendering and timing, and absence of a user-visible restart banner outside
the fixture.

## Activity visibility A/B

Run the same harness with Activity on against both the original bridge and
the candidate. In the setup above, keep the clean `428f063` archive in
`$scratch/telegram` for A. Install the candidate checkout's locked dependencies
and point `candidate` at its root for B. Reuse the same isolated core and native
binaries.

```bash
candidate=/path/to/telegram-continuity-candidate
for rt in codex claude; do
  for verdict in visible hidden; do
    bridge="$scratch/telegram"
    if [ "$verdict" = hidden ]; then bridge="$candidate"; fi
    PROOF_TELEGRAM_ACTIVITY=1 PROOF_EXPECT_ACTIVITY_TRANSITION=$verdict \
      bun "$candidate/scripts/proof-continuation-telegram.ts" \
      "$scratch/core" "$scratch/iapeer" "$bridge/src/cli.ts" \
      "$rt" "$(command -v "$rt")" "$artifacts"
  done
done
```

The first native tool in the original turn does real work (`printf`) with a
quotation of `self-fresh`. The provider waits for its ordinary gesture to
reach the Bot API, then issues the real direct `self-fresh --message` tool
call. The transition uses the same command in A/B and carries the explicit
restart description on Claude. Before comparing the Bot API, the harness
requires both actual commands in sequence in the real old transcript, plus
the generation change and the substantive reply containing the quotation.
A must show the transition gesture and B must not; normal work and the
quoted chat reply must be visible in both. The smaller Activity polling/edit
intervals are the same in A/B.

The classifier is a deliberately bounded literal shell grammar. It
recognizes the direct iapeer executable name or path (including quoted
literal paths), the supervised `$IAP_BIN` spelling, and these complete
argument lists: `self-fresh`, `self-fresh --on-next-input`,
`self-fresh --message NOTE`, or `self-fresh --message=NOTE`. Only native
Claude `Bash`, Codex `exec_command`/`shell`/`bash` function calls and
OpenCode `bash` parts use it, before label normalization. Activity's
ordinary splash and turn summary stay enabled. Arguably similar wrapper
scripts, redirects, substitution, variable-expanded notes, compound
commands and native formats without the recognized structured args are not
classified. Chat messages, other tool descriptions and transcript history
are not filtered. A/B proves a real eager call and neighboring work for
Claude and Codex; parking remains a genuine quiet-session CLI test and
the native park gesture is covered at the parser boundary. OpenCode
classification is unit-only; no external Telegram was contacted.

## OpenCode 1.19.3: Telegram A/B and both continuity modes

Run the OpenCode variant of the same harness. It reads real user-role and Bash
records from the core-owned native journal, joins them by launch/session/message
ID, and checks those IDs against the core's three custody receipts (original,
continuation and first ordinary message after park). It drives the real
native Bash tool through the OpenAI-compatible loopback model server; the
Bot API fixture and security boundary are unchanged. The parked CLI is called
with the real idle hosting's token, not as a native model tool during a busy
turn. An outstanding native turn is deliberately not treated as idle.

From the Telegram repository, with the amended harness in the working tree
and a seed directory containing only OpenCode 1.19.3 plugin dependencies
(`package.json`, `package-lock.json`, `node_modules`; other files there
are not read/copied by the harness):

```bash
set -euo pipefail
scratch=$(mktemp -d /tmp/tg-oc.XXXXXX)
trap 'rm -rf "$scratch"' EXIT
artifacts=$(mktemp -d /tmp/telegram-opencode-evidence.XXXXXX)
seed=/absolute/path/to/opencode-dependency-seed
mkdir "$scratch/core" "$scratch/a" "$scratch/b"
git -C ../iapeer archive 24de49f | tar -xf - -C "$scratch/core"
git archive 428f063 | tar -xf - -C "$scratch/a"
git archive e02b6b1 | tar -xf - -C "$scratch/b"
for dir in core a b; do
  (cd "$scratch/$dir" && bun install --frozen-lockfile --ignore-scripts)
done
(cd "$scratch/core" && bun build --compile src/cli/index.ts --outfile "$scratch/iapeer")
codesign --force --sign - "$scratch/iapeer"
for verdict in visible hidden; do
  bridge=a
  if [ "$verdict" = hidden ]; then bridge=b; fi
  PROOF_TELEGRAM_ACTIVITY=1 PROOF_EXPECT_ACTIVITY_TRANSITION=$verdict \
    bun scripts/proof-continuation-telegram.ts \
    "$scratch/core" "$scratch/iapeer" "$scratch/$bridge/src/cli.ts" \
    opencode "$(command -v opencode)" "$artifacts" "$seed"
done
printf 'Evidence: %s\n' "$artifacts"
```

A must show the direct Bash transition description; B must show neither that
gesture nor the continuation header/quotation/internal acceptance text in
the Bot API. In both, the distinct neighboring Bash activity describing a
quotation of `self-fresh` remains visible, and the quoted substantive reply
lands exactly once in the original bot/chat. This does not prove external
Telegram, Web, provider judgement, ACK-cut/replay, or visibility on a
model-initiated busy-turn park (this stand parks the native endpoint while idle).
