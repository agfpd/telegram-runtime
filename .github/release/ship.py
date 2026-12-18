#!/usr/bin/env python3
"""Resume a PM-accepted Telegram release. Rehearsal never dispatches."""
import argparse
import base64
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

HERE = Path(__file__).resolve().parent
REPO = "agfpd/telegram-runtime"
WORKFLOW = ".github/workflows/publish.yml"


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def run(*argv):
    return subprocess.check_output(argv, text=True).strip()


def api(path):
    return json.loads(run("gh", "api", "repos/" + REPO + "/" + path))


def registry():
    return json.loads(run("curl", "-fsS", "--max-time", "30",
                          "https://registry.npmjs.org/@agfpd%2ftelegram-runtime"))


def integrity(s, pack):
    record = pack["versions"].get(s["tag"][1:])
    if record is None:
        return False
    require(record["dist"]["integrity"] == s["sri"], "STOP: npm integrity mismatch")
    return True


def save(path, s):
    tmp = path.with_suffix(".tmp")
    with tmp.open("w") as f:
        json.dump(s, f, indent=2)
        f.flush()
        os.fsync(f.fileno())
    tmp.replace(path)
    fd = os.open(path.parent, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def accept(tag, commit, archive):
    require(re.fullmatch("[a-f0-9]{40}", commit), "use full reviewed commit")
    require(run("git", "rev-parse", "--verify", f"refs/tags/{tag}^{{commit}}") == commit,
            "tag differs from acceptance")
    raw = Path(archive).read_bytes()
    sha = hashlib.sha256(raw).hexdigest()
    sri = "sha512-" + base64.b64encode(hashlib.sha512(raw).digest()).decode()
    run(sys.executable, HERE / "verify.py", ".", commit, tag, archive, sha)
    pkg = json.loads(run("git", "show", commit + ":package.json"))
    return dict(tag=tag, commit=commit, sha=sha, sri=sri, compatibility=pkg.get("iapeerCompatibility"))


def gate(s):
    proof = f"mac-v1:{s['commit']}:{s['sha']}"
    with subprocess.Popen([HERE / "mac-gate.sh", s["tag"], s["sha"]], text=True,
                          stdout=subprocess.PIPE) as p:
        last = ""
        for line in p.stdout:
            last = line.strip()
            print(last, flush=True)
        require(p.wait() == 0 and last == proof, "native gate failed")
    return proof


def check_delivery_code(head):
    require(re.fullmatch("[a-f0-9]{40}", head), "invalid workflow SHA")
    for file in [WORKFLOW, ".github/release/verify.py"]:
        blob = subprocess.check_output(["git", "show", head + ":" + file])
        require(blob == Path(file).read_bytes(), "unreviewed workflow or verifier; fetch and review main")


def check_run(s):
    rid = s["run"]
    prefix = "actions/runs/" + str(rid)
    info = api(prefix)
    require(info["path"] == WORKFLOW and info["head_branch"] == "main" and
            info["event"] == "workflow_dispatch" and info["run_attempt"] == 1 and
            info["head_repository"]["full_name"] == REPO, "not an original main Publish dispatch")
    check_delivery_code(info["head_sha"])
    if s.get("head"):
        require(info["head_sha"] == s["head"], "dispatch revision changed")
    if info["status"] != "completed":
        return False
    require(info["conclusion"] == "success", "Publish failed: reconcile registry; never redispatch blindly")
    jobs = api(prefix + "/jobs")["jobs"]
    require(sorted(j["name"] for j in jobs) == ["publish", "verify"] and
            all(j["conclusion"] == "success" and "ubuntu-latest" in j["labels"] for j in jobs),
            "expected two successful Linux jobs (not dry-run)")
    logs = run("gh", "run", "view", str(rid), "--repo", REPO, "--log")
    line = rf"^verify\t[^\n]* Verified {re.escape(s['tag'])} {s['commit']}: \d+ Git files, archive sha256={s['sha']}$"
    require(re.search(line, logs, re.M) and
            re.search(r"^publish\t[^\n]* registry integrity: " + re.escape(s["sri"]) + "$", logs, re.M),
            "missing exact Linux receipt; inspect run")
    return True


def dispatch(s, persist):
    pack = registry()
    current = pack["dist-tags"]["latest"]
    parts = lambda v: tuple(map(int, v.split(".")))
    require(re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", current) and parts(current) < parts(s["tag"][1:]),
            "latest already at or beyond target: inspect npm before dispatch")
    require(not integrity(s, pack), "already published: supply existing --run, not another dispatch")
    s["head"] = api("commits/main")["sha"]
    check_delivery_code(s["head"])
    require(api("commits/" + s["tag"])["sha"] == s["commit"], "remote tag changed")
    # Even loss of the HTTP response cannot trigger another dispatch.
    s["intent"] = True
    persist()
    url = run("gh", "workflow", "run", "publish.yml", "--repo", REPO, "--ref", "main",
              "-f", "tag=" + s["tag"], "-f", "sha256=" + s["sha"],
              "-f", "mac_gate=" + s["gate"], "-f", "publish=true")
    m = re.fullmatch("https://github.com/" + REPO + r"/actions/runs/(\d+)", url)
    require(m, "unknown dispatch outcome; reconcile with --run")
    s["run"] = int(m[1])
    persist()


def ship(a, path):
    s = json.loads(path.read_text()) if path.exists() else {}
    persist = lambda: save(path, s)
    if a.accept:
        accepted = accept(a.tag, *a.accept)
        require(not s or all(s[k] == v for k, v in accepted.items()), "acceptance changed")
        if not s:
            s.update(accepted)
            persist()
    require(s and s["tag"] == a.tag, "first use --accept COMMIT TGZ")
    if not s.get("gate"):
        require(not a.pm_publish and not a.pm_deploy, "separate native acceptance required")
        s["gate"] = gate(s)
        persist()
    require(s["gate"] == f"mac-v1:{s['commit']}:{s['sha']}", "invalid gate")
    print(s["gate"], flush=True)
    if s.get("operation") and not a.rehearse:
        from activation import activate
        return activate(s, persist, None)
    if a.run:
        require(a.run > 0 and s.get("run", a.run) == a.run, "run mismatch")
        if not a.rehearse:
            require(s.get("intent"), "cannot import unapproved dispatch")
        s["run"] = a.run
        persist()
    if not s.get("run"):
        require(not s.get("intent"), "dispatch outcome unknown: inspect Actions and supply --run ID")
        if not a.pm_publish:
            print("STOP: review Mac result; PM publication approval required")
            return
        dispatch(s, persist)
    print("Linux Publish", s["run"], flush=True)
    deadline = time.monotonic() + a.wait
    while not check_run(s):
        require(time.monotonic() < deadline, "Publish pending; resume same journal")
        time.sleep(15)
    pack = registry()
    while not integrity(s, pack):
        require(time.monotonic() < deadline, "npm version absent; resume same journal")
        time.sleep(15)
        pack = registry()
    s["published"] = True
    persist()
    print("Linux Publish + npm verified", s["tag"], s["sri"], "latest", pack["dist-tags"]["latest"])
    if a.rehearse:
        print("REHEARSAL: no dispatch or activation")
        return
    if not a.pm_deploy:
        print("STOP: PM activation approval and compatible v2 host required")
        return
    from activation import activate
    activate(s, persist, pack["dist-tags"]["latest"])


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("tag")
    parser.add_argument("--accept", nargs=2, metavar=("COMMIT", "TGZ"))
    parser.add_argument("--run", type=int)
    parser.add_argument("--wait", type=int, default=1200)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--rehearse", action="store_true")
    modes.add_argument("--pm-publish", action="store_true")
    modes.add_argument("--pm-deploy", action="store_true")
    a = parser.parse_args()
    require(re.fullmatch(r"v\d+\.\d+\.\d+", a.tag), "invalid tag")
    require(not (a.accept and (a.pm_publish or a.pm_deploy)), "separate PM decision required")
    os.chdir(HERE.parent.parent)
    os.umask(0o077)
    directory = Path.home() / ".local/state/telegram-release" / ("proof" if a.rehearse else "live")
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        ship(a, directory / (a.tag + ".json"))


if __name__ == "__main__":
    main()
