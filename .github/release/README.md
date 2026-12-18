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
