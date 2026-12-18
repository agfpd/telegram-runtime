"""Telegram-side checks only. The core owns staging, restart and recovery."""
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import time
import uuid

COMPAT = "telegram-submission-v2"


def check(ok, why):
    if not ok:
        raise RuntimeError(why)


def version(v):
    check(re.fullmatch(r"\d+\.\d+\.\d+", v), "unsupported version")
    return tuple(map(int, v.split(".")))


def core(*args):
    proc = subprocess.run(["iapeer", "accepted-runtime", *args], capture_output=True,
                          text=True, timeout=600)
    if not proc.stdout.strip():
        raise RuntimeError("no accepted-runtime response; check core version and journal")
    return proc.returncode, json.loads(proc.stdout)


def installed(root, binary):
    manifest = json.loads((root / "runtimes/telegram/runtime.json").read_text())
    check(manifest["runtime"] == "telegram" and
          manifest.get("package", "@agfpd/telegram-runtime") == "@agfpd/telegram-runtime" and
          Path(manifest["selfConfig"]["command"]).resolve() == binary and not binary.is_symlink(),
          "nonstandard runtime")
    subprocess.run(["/usr/bin/codesign", "--verify", "--strict", binary], check=True, timeout=30)
    return manifest["version"], hashlib.sha256(binary.read_bytes()).hexdigest()


def preflight(root, binary, s, latest):
    target = s["tag"][1:]
    check(s["compatibility"] == COMPAT and version(target)[:2] == (0, 31) and version(target)[2] > 21,
          "migration or missing reviewed compatibility: offline procedure only")
    check(latest == target, "foreign latest; refusing activation")
    old, digest = installed(root, binary)
    check((0, 31, 21) <= version(old) < version(target), "migration/downgrade not allowed")
    stores = list((root / "state/telegram").glob("*/submissions/queue.sqlite"))
    check(stores, "no Telegram v2 store")
    for db in stores + [root / "state/lifecycle/submission-v1/queue.sqlite"]:
        con = sqlite3.connect(db.as_uri() + "?mode=ro", uri=True)
        try:
            check(con.execute("PRAGMA user_version").fetchone() == (2,), "migration required")
        finally:
            con.close()
    rc, cap = core("--protocol")
    check(rc == 0 and cap["version"] == 1, "accepted-runtime v1 required")
    return dict(operation=str(uuid.uuid4()), old=old, digest=digest, root=str(root), binary=str(binary))


def healthy(binary, peers):
    check(peers and len({p["personality"] for p in peers}) == len(peers), "no unique active peers")
    for peer in peers:
        def probe(*args):
            return json.loads(subprocess.check_output([binary, *args, "--json"],
                              cwd=peer["cwd"], timeout=15, text=True))
        pid = peer["pid"]
        check(isinstance(pid, int) and pid > 1 and 0 < peer["startedAt"] <= time.time()*1000,
              "invalid process receipt")
        os.kill(pid, 0)
        doctor = probe("doctor")
        check(doctor["ok"] and doctor["owner"]["personality"] == peer["personality"], "doctor failed")
        polling = probe("polling", "--log", peer["log"])
        bots = {b["key"] for b in doctor["bots"]}
        check(polling["ok"] and bots and bots == {b["botKey"] for b in polling["bots"]}, "bot set changed")
        for bot in polling["bots"]:
            ts = datetime.datetime.fromisoformat(bot["heartbeatAt"].replace("Z", "+00:00"))
            check(bot["status"] == "healthy" and ts.timestamp()*1000 >= peer["startedAt"] and
                  bot["heartbeatAgeMs"] >= 0, "old heartbeat")
        os.kill(pid, 0)


def verify_health(root, binary, result, expected, timeout):
    check(installed(root, binary) == (expected, result["sha256"]), "installed bytes/version mismatch")
    deadline = time.monotonic() + timeout
    while True:
        try:
            healthy(binary, result["peers"])
            return
        except Exception:
            if time.monotonic() >= deadline:
                raise
            time.sleep(3)


def activate(s, persist, latest, timeout=375):
    check(s.get("published"), "missing registry receipt")
    root = Path(os.getenv("IAPEER_ROOT") or Path.home() / ".iapeer").resolve()
    binary = Path(os.getenv("IAPEER_BIN_DIR") or Path.home() / ".local/bin").resolve() / "telegram-runtime"
    target = s["tag"][1:]
    fresh = not s.get("operation")
    if fresh:
        s.update(preflight(root, binary, s, latest))
        persist()
    check(str(root) == s["root"] and str(binary) == s["binary"], "host changed")
    if s.get("final"):
        print("Already settled", s["operation"], s["final"])
        check(s["final"] == "committed", "previous activation not successful")
        return
    prefix = ["telegram", "--accepted", s["operation"]]

    def request(action):
        args = ["--action", action]
        if action == "apply":
            args += ["--expected-version", target, "--integrity", s["sri"],
                     "--from-version", s["old"], "--from-sha256", s["digest"],
                     "--compatibility", COMPAT]
        code, result = core(*prefix, *args)
        print(s["operation"], action, code, result["state"], flush=True)
        if result.get("detail"):
            print("Core:", result["detail"], flush=True)
        check(result["operation"] == s["operation"], "wrong operation")
        if result["state"] in ("pending", "committed", "rolled-back"):
            check(result["from"] == s["old"] and result["to"] == target, "wrong transition")
            check(code == 0 or result["state"] == "rolled-back", "ambiguous core receipt")
        return result

    result = request("apply" if fresh else "status")
    if result["state"] in ("applying", "rolling-back"):
        result = request("rollback")
    if result["state"] == "pending":
        if s.get("decision") != "rollback":
            try:
                verify_health(root, binary, result, target, timeout)
                s["decision"] = "commit"
            except Exception as exc:
                print("health failed:", type(exc).__name__)
                s["decision"] = "rollback"
            persist()
        result = request(s["decision"])
    state = result["state"]
    check(state in ("committed", "rolled-back"), "operator reconciliation required: " + state)
    if state == "rolled-back":
        check(result["sha256"] == s["digest"], "old bytes not restored")
    verify_health(root, binary, result, target if state == "committed" else s["old"], timeout)
    s["final"] = state
    persist()
    check(state == "committed", "activation failed; restored version verified")
