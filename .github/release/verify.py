"""Compare accepted bytes with the tagged Git tree. Never execute package code."""
import hashlib
import json
import re
import subprocess
import sys
import tarfile
import unicodedata
from pathlib import Path

source, commit, tag, archive, digest = sys.argv[1:]
def check(condition, message):
    if not condition:
        raise SystemExit(message)

def git(*args):
    return subprocess.check_output(["git", "-C", source, *args])

check(re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", tag), "bad tag")
check(re.fullmatch("[0-9a-f]{40}", commit), "bad commit")
check(git("rev-parse", "--verify", commit + "^{commit}").decode().strip() == commit, "not a commit")
check(re.fullmatch("[0-9a-f]{64}", digest), "bad digest")
check(hashlib.sha256(Path(archive).read_bytes()).hexdigest() == digest, "archive SHA-256 mismatch")
pkg = json.loads(git("show", commit + ":package.json"))
check(pkg["name"] == "@agfpd/telegram-runtime" and "v" + pkg["version"] == tag, "wrong package or version")
check(pkg["repository"]["url"] == "git+https://github.com/agfpd/telegram-runtime.git", "wrong repository")
check("publishConfig" not in pkg, "publishConfig override forbidden")

# macOS npm may write decomposed Unicode filenames. Compare contents exactly.
norm = lambda s: unicodedata.normalize("NFC", s)
expected = {}
for entry in git("ls-tree", "-rz", commit).split(b"\0"):
    if not entry:
        continue
    meta, raw = entry.split(b"\t", 1)
    path = norm(raw.decode())
    if (path in ("LICENSE", "README.md", "package.json", "CHANGELOG.md", "tsconfig.json")
            or path.startswith(("bin/", "src/", "vendor/", "docs/ru/"))
            or re.fullmatch(r"docs/[^/]+\.md", path)
            or (path.startswith("scripts/") and path in pkg["files"])):
        check(path not in expected and meta.startswith(b"100"), "invalid Git member")
        expected[path] = meta.split()[2].decode()

seen = set()
with tarfile.open(archive, "r:gz") as tar:
    for item in tar:
        parts = norm(item.name).split("/")
        check(item.isfile() and parts[0] == "package" and len(parts) > 1 and
              not any(x in ("", ".", "..") for x in parts) and "\\" not in item.name, "unsafe member")
        path = "/".join(parts[1:])
        check(path not in seen, "duplicate member")
        seen.add(path)
        if path.startswith("node_modules/"):
            continue  # bundled dependencies are pinned by the full archive hash
        check(path in expected, "unexpected package file")
        data = tar.extractfile(item).read()
        blob = b"blob %d\x00" % len(data) + data
        check(hashlib.sha1(blob).hexdigest() == expected[path], "source mismatch: " + path)
check(expected.keys() <= seen and "node_modules/grammy/package.json" in seen, "incomplete package")
print(f"Verified {tag} {commit}: {len(expected)} Git files, archive sha256={digest}")
