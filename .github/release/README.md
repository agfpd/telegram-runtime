# Release gate (supersedes direct npm publish)

Only the releasing PM authorizes publication. Push the reviewed revision first;
freeze its tag and attach the accepted npm pack archive to the GitHub Release.
Do not rebuild, edit, move the tag or reuse results for another archive.
From a clean, reviewed main on a local Mac (Bun 1.3.13, Python 3, Xcode
command line tools, authenticated gh, origin = agfpd/telegram-runtime):

    git fetch origin --tags
    tag=vX.Y.Z
    sha=... # independent acceptance record, not a hash taken from the download
    .github/release/mac-gate.sh "$tag" "$sha"
    gate=... # copy the final mac-v1:COMMIT:SHA256 line only after successful exit
    gh workflow run publish.yml --ref main -f tag="$tag" -f sha256="$sha" -f mac_gate="$gate" -f publish=false

Review the tag revision and all native results: frozen install, vendor check,
tests, typecheck and real install/signature proof of the exact asset in temporary
directories. Run only reviewed code; temporary HOME is not a sandbox. The PM's
explicit confirmation is trust in the releasing operator, **not** cryptographic
proof of local execution. No new signing key. Repeat after any change.

Check verify succeeded and publish was skipped. To test rejection use the same
confirmation and 64 zeroes for sha256 with publish=false. Only after separate
release authorization repeat the valid dispatch with publish=true. Never rerun
an old workflow to bypass this gate. Independent CI is not the dispatch gate.

Linux checks ancestry, tagged Git file bytes (Unicode-normalized names),
package metadata and whole asset digest including bundled dependencies. Only
the separate publish job has OIDC; no checkout, lifecycle scripts or rebuild.
It rechecks tag and bytes, requires npm provenance, and polls registry SHA-512.
If verification after upload fails, inspect npm before retrying. Activation via
iapeer update-runtime remains a separate operator action.

## Resumable command (preferred for ordinary delivery)

Use **one** PM workstation, login, reviewed checkout and journal for a release.
The input is an already accepted local pack, its reviewed full commit, a
frozen remote tag and matching existing GitHub Release asset. This tool does
not push, create tags or assets, or grant permissions. Use the actual approved
file, not a fresh download as the acceptance record. Fetch main and tags first;
the workflow and verifier on main must match the reviewed checkout. Requires
Python 3.11+, gh with workflow dispatch run URLs, curl and the Mac prerequisites
above. Do not run concurrent manual updates or a second publisher.

    ship=.github/release/ship.py
    "$ship" "$tag" --accept "$commit" "$accepted_tgz"

This records the local SHA-256 and SHA-512, compares package source with Git
and runs the native gate against the remote asset. Inspect the result and
compare the displayed revision/digest with the acceptance record. **Stop here
for the releasing PM.** An independent, explicit PM decision after the Mac
check is required; never automate the next flag in a pipeline or grant it to
the implementer. Like direct workflow dispatch this is procedural trust in
the operator, not cryptographic identity or proof. No hash transcription.

    "$ship" "$tag" --pm-publish

The same command dispatches Publish on main, waits for both Linux jobs,
checks the tagged revision, archive and registry receipt in the actual job
logs and independently checks npm SHA-512. A skipped job, rerun, inaccessible
logs or mismatched workflow is not a valid receipt. If publication succeeded
but later checks failed, inspect npm and Actions; **do not republish**.
Activation is a separate authority boundary. Only after warning the owner,
receiving activation GO, and reviewing the transition as reversible (no
data or profile migrations), the PM can continue:

    "$ship" "$tag" --pm-deploy

This authorizes a restart and rollback if health fails, not a migration.
Only compatible 0.31.x upgrades from .21+ on an existing v2 host, with
explicit `"iapeerCompatibility": "telegram-submission-v2"` in the **target**
package and matching npm latest, qualify. Never add that declaration by
default: review it for each release. The .20→.21 transition is deliberately
excluded (docs/07 and core docs/28). No automatic activation on .184.
Requires a core with `iapeer accepted-runtime --protocol` version 1.
Never substitute latest-only update-runtime or foundation rollback here.

Confirm previous health and exclude other installers and operator changes
for the entire operation. Per core docs/29, only the binary and manifest are
swapped: no docs refresh, self-config, profile rewrites or data rollback.
The core owns archive pinning by SRI, staging, signatures, endpoint snapshot,
restart and durable commit/rollback. The client verifies installed manifest,
Mach-O signature, binary digest, live PID, doctor and all bots' successful
polling heartbeats since each restart (375 s grace). The core checks process
identity at commit. Polling is not a full Telegram round trip. Health failure
before commit requests rollback and verifies restored bytes and health;
a verified rollback still exits unsuccessfully. After commit a failed
post-check requires operator attention, not an automatic downgrade.

### Resume, including an interrupted installation

    "$ship" "$tag"

Use the same command without approval flags. A local lock and atomic journal
under ~/.local/state/telegram-release/live record dispatch intent before
network I/O and operation UUID before apply. Never edit, delete or copy that
journal to force a retry. With a stored run ID the command observes only
that run. If dispatch response was lost, inspect GitHub first and bind the
identified original run with `--run ID`; no blind repeat. If ambiguous, stop.
Use `--wait SECONDS` to bound polling (default 1200; 0 checks once).
Once activation begins, resume goes directly to core status even offline.
Pending means recheck health; interrupted applying/rolling-back means request
rollback. Unknown/rejected/recovery-required or inconsistent evidence means
stop and reconcile with the core operator. Do not start a second operation.
No cross-host mutual exclusion is claimed for PM journals.

### Safe reproduction

Rehearsal uses the separate proof journal. It never invokes workflow
dispatch, accepted-runtime or any host update. Existing Mac receipts are
reused on resume. For the accepted .20 asset and its original successful
Linux Publish run (requires retained Actions logs):

    python3 -B .github/release/ship.py v0.31.20 --rehearse --run 50329509352 \
      --accept baf57ba2e9eb917cdbb13842e9f922d2d99361d7 /tmp/agfpd-telegram-runtime-0.31.20.tgz
    python3 -B .github/release/ship.py v0.31.20 --rehearse
    python3 -B .github/release/test_ship.py
    python3 -B .github/release/proof.py /private/tmp/iap-runtime-accepted /tmp/agfpd-telegram-runtime-0.31.21.tgz

The last command requires the core checkout with its accepted-runtime fixture
and dependencies. It runs only in temporary homes: frozen .21 and a synthetic
.22 version/compatibility fixture, core handler and actual signed installation,
doctor and polling reader; local archive instead of npm, simulated supervised
process and polling events instead of launchd/Telegram. It checks wrong latest,
migration refusal, client interruption after health, idempotent completion,
unhealthy candidate rollback and process kill during installation. No PM
approval or production workflow dispatch is part of these checks.
