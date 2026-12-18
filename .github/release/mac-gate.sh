#!/bin/bash
# Run from the reviewed delivery branch, never from the accepted package.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
tag=${1:?version tag}
sha=${2:?accepted sha256}
[[ $(uname -s) == Darwin && $(bun --version) == 1.3.13 ]]
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ && "$sha" =~ ^[0-9a-f]{64}$ ]]
ref=refs/tags/$tag
commit=$(git rev-parse --verify "$ref^{commit}")
remote=$(git ls-remote origin "$ref" "$ref^{}" | awk 'END{print $1}')
[[ "$remote" == "$commit" ]]
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
asset="agfpd-telegram-runtime-${tag#v}.tgz"
gh release download "$tag" --repo agfpd/telegram-runtime --pattern "$asset" --dir "$dir"
python3 .github/release/verify.py . "$commit" "$tag" "$dir/$asset" "$sha"
mkdir "$dir/source" "$dir/home"
git archive "$commit" | tar xf - -C "$dir/source"
tar xzf "$dir/$asset" -C "$dir"
# No GitHub/npm auth or peer identity in the native test environment.
(
  cd "$dir/source"
  env -i PATH="$PATH" HOME="$dir/home" TMPDIR="$dir" LANG=en_US.UTF-8 /bin/bash -ec '
    bun install --frozen-lockfile
    bun run vendor:check
    bun run test
    bun run typecheck
    bun ../package/scripts/verify-install.ts --output "$TMPDIR/proof"
  '
)
[[ "$(shasum -a 256 "$dir/$asset" | cut -d' ' -f1)" == "$sha" ]]
echo "mac-v1:$commit:$sha"
