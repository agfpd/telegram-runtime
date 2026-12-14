# Assessment v1 — isolated Telegram proof

Run `bun test tests/assessment.test.ts` and `bun scripts/verify-assessment.ts`.
Optionally pass an absolute core checkout as argument one to use its wire codec,
and a web-runtime checkout as argument two to also exercise the three candidate
implementations of live evidence together. The latter requires core's
`confirmedEvidence` and web-runtime's `WebIngress`.

The proof starts a real bridge process per scenario with private HOME and
IAPEER_ROOT under /tmp, fake grammY transport, stub send CLI and **fixture**
native transcripts. No daemon, PTY, model, real credentials or Telegram calls.
Checks: doctor, failed/delayed and successful sends, active pre-submit fence,
native marker after unlink, real input quoting that same marker, late service
tool after the real turn starts, outbound starting with the marker, typing
and Activity recovery. Repeated with Activity switched off. The optional
cross-check returns previously healthy bytes to disk after a failed write:
the live nonce challenge must still disallow the assessment.

Operational boundaries:

* Start the bridge after enabling assessment-v1. Disable is observed on the
  next poll/heartbeat or probe; re-enabling requires a bridge restart.
  File and socket are both required. On macOS use a socket path <104 bytes.
  Every poller needs a successful getUpdates within 45 s. Handler stalls
  can therefore conservatively interrupt proof of silence.
* No independent history renderer: Telegram retains what the bot sent.
  Only real inbound starts a watcher. Maintenance is excluded **before**
  rendering, including step counts and token samples. An already sent
  typing action from real work expires on Telegram's own timer.
* The EOF seed examines up to 1 MiB of recent history (also the preceding
  OpenCode generation for a short live journal). Replay from byte zero
  and live tails classify every complete row. Missing boundaries or late
  unlinked tools cannot be attributed perfectly; native ancestry/turn wins,
  otherwise use the latest native user input. An IAP quote is not a marker.
* The bridge never censors outbound envelopes, notices or approval cards
  based on peer busy state or message text. Untagged traffic cannot safely
  be classified as maintenance. The source must not send service messages.
