"""Temporary dual-version install. No launchd, real Telegram, registry or dispatch."""
import base64
import hashlib
import shlex
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import uuid

from activation import activate, COMPAT, installed
from ship import save, require

HERE = Path(__file__).resolve().parent
os.chdir(HERE.parent.parent)
fixture = Path(sys.argv[1]).resolve() / "scripts/accepted-runtime-fixture.ts"
base = Path(sys.argv[2]).resolve()
require(fixture.is_file(), "need core accepted-runtime fixture")
# The review commit need not have a tag.
subprocess.run([sys.executable, HERE / "verify.py", ".", "e4176e4aad0a542dbd7bd8936bd4b0bc75f3e5e0",
                "v0.31.21", base, "a35cdfa6612913cf3d22ff2d27a298ae92555272dfd698e53285afc7a3b9ae28"], check=True)


def put(path, obj, mode=0o600):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(obj if isinstance(obj, str) else json.dumps(obj))
    path.chmod(mode)


def expect(fn, why):
    try:
        fn()
    except RuntimeError as exc:
        if why in str(exc):
            print("PASS", why)
            return
        raise
    raise RuntimeError("not refused: " + why)


def scenario(tmp, fault):
    home = Path(tmp).resolve()
    root = home / "iap"
    binary = home / "bin/telegram-runtime"
    archive = home / "candidate.tgz"
    journal = home / "journal.json"
    bun = shutil.which("bun")
    os.environ.clear()
    os.environ.update(HOME=str(home), IAPEER_ROOT=str(root), IAPEER_BIN_DIR=str(binary.parent),
                      PATH=f"{binary.parent}:{Path(bun).parent}:/usr/bin:/bin:/usr/sbin:/sbin",
                      IAPEER_TEST_SANDBOX="1", ACCEPTED_TG_ARCHIVE=str(archive), TMPDIR=str(home))
    os.chdir(home)
    subprocess.run(["tar", "-xzf", base], check=True)
    subprocess.run([bun, "--no-install", "package/src/cli.ts", "self-install"], check=True)
    old = installed(root, binary)
    meta = Path("package/package.json")
    pkg = json.loads(meta.read_text())
    pkg.update(version="0.31.22", iapeerCompatibility=COMPAT)
    put(meta, pkg)
    subprocess.run(["tar", "-czf", archive, "package"], check=True)
    sri = "sha512-" + base64.b64encode(hashlib.sha512(archive.read_bytes()).digest()).decode()
    owner = dict(personality="human", intelligence="natural", runtime="telegram",
                 default_runtime="telegram", runtimes=["telegram"], cwd=str(home / "human"),
                 interfaces=dict(telegram=dict(user_id="42")))
    agent = dict(personality="agent", intelligence="artificial", runtime="codex",
                 runtimes=["codex"], cwd=str(home / "agent"),
                 interfaces=dict(telegram=dict(bot_username="probe_bot")))
    put(home / "human/.iapeer/peer-profile.json", owner)
    put(home / "agent/.iapeer/peer-profile.json", agent)
    put(root / "peers-profiles.json", dict(version=2, peers=[owner, agent]))
    put(root / "runtimes/telegram/bots/probe_bot/.env", "TELEGRAM_BOT_TOKEN=7:fake\n")
    store = str(uuid.uuid4())
    for name, schema in [("lifecycle/submission-v1", "CREATE TABLE ledger(storeId TEXT);"
                          f"INSERT INTO ledger VALUES ('{store}')"),
                         ("telegram/human/submissions", "CREATE TABLE control(store TEXT,blocked TEXT);"
                          f"INSERT INTO control VALUES ('{store}',NULL)")]:
        db = root / "state" / name / "queue.sqlite"
        db.parent.mkdir(parents=True, exist_ok=True)
        con = sqlite3.connect(db)
        con.executescript("PRAGMA user_version=2;" + schema)
        con.close()
    put(home / "bin/iapeer", "#!/bin/sh\nexec bun " + shlex.quote(str(fixture)) + ' "$@"\n', 0o700)
    # Only the supervised process / Bot API evidence is simulated. Doctor
    # and polling are actual commands of the installed signed binary.
    put(home / "driver.ts", """
const meta = await Bun.file(process.env.IAPEER_ROOT+'/runtimes/telegram/runtime.json').json()
const bad = meta.version==='0.31.22' && await Bun.file(process.env.HOME+'/fail').exists()
const beat = () => console.log('telegram-runtime polling '+JSON.stringify({
 ts:new Date().toISOString(),evt:bad?'poll.error':'poll.heartbeat',botKey:'probe_bot',generation:1,cycles:1}))
beat()
setInterval(beat,250)
""")
    put(home / "bin/fixture-run", '#!/bin/sh\nexec bun "$HOME/driver.ts"\n', 0o700)
    if fault == "poll":
        put(home / "fail", "inject bad candidate heartbeat")
    s = dict(published=True, tag="v0.31.22", compatibility=COMPAT, sri=sri)
    persist = lambda: save(journal, s)
    expect(lambda: activate(s, persist, "0.31.23"), "foreign latest")
    expect(lambda: activate(dict(s, tag="v0.31.21"), persist, "0.31.21"), "migration")
    dbcon = sqlite3.connect(db)
    dbcon.execute("PRAGMA user_version=1")
    expect(lambda: activate(s, persist, "0.31.22"), "migration")
    dbcon.execute("PRAGMA user_version=2")
    dbcon.close()
    require(not journal.exists() and installed(root, binary) == old, "preflight mutation")
    try:
        subprocess.run(["iapeer", "fixture-start","human"], check=True)
        if fault == "kill":
            os.environ["FIXTURE_FAILURE"] = "exit"
            expect(lambda: activate(s, persist, "0.31.22", 8), "no accepted-runtime response")
            del os.environ["FIXTURE_FAILURE"]
            s = json.loads(journal.read_text())
            expect(lambda: activate(s, persist, None, 8), "restored version verified")
            require(installed(root, binary) == old, "interrupted rollback differs")
        elif fault == "poll":
            expect(lambda: activate(s, persist, "0.31.22", 4), "restored version verified")
            require(installed(root, binary) == old, "rollback differs")
        else:
            def interrupt():
                persist()
                if s.get("decision"):
                    raise RuntimeError("simulated client interruption")
            expect(lambda: activate(s, interrupt, "0.31.22", 8), "simulated client interruption")
            s = json.loads(journal.read_text())
            activate(s, persist, None, 8)
            activate(s, persist, None, 8)
            require(installed(root, binary)[0] == "0.31.22", "wrong installed version")
    finally:
        subprocess.run(["iapeer", "fixture-stop","human"], check=True)
        os.chdir(HERE)


for fault in ["resume", "poll", "kill"]:
    with tempfile.TemporaryDirectory(dir="/tmp", prefix="tg-accepted-") as tmp:
        scenario(tmp, fault)
    print("PASS", fault)
