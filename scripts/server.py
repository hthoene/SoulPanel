#!/usr/bin/env python3
"""A real Soulshale server with SoulPanel, in a new world below target/server.

usage: server.py run     starts it with its console; `stop` ends it

Builds the package first; SKIP_BUILD=1 uses the one in dist/. By starting the server you accept
Minecraft's EULA (https://aka.ms/MinecraftEULA). SOULSHALE names another program of the server than
the pinned release. `trial.py` tries everything with the service and a browser.
"""

import atexit
import contextlib
import hashlib
import os
import pathlib
import platform
import re
import shutil
import signal
import socket
import subprocess
import sys
import threading
import time
import urllib.request

from project import ID, ROOT, TARGET

RELEASE = "0.1.0-beta.44"
GAME = "26.4.1"
BUILDS = {
    ("Linux", "x86_64"): ("linux-x86_64-gnu", "a8e07952304140003bd933cfa669ed7bba7b4014f05689c7a1f699df0cb111b3"),
    ("Linux", "aarch64"): ("linux-aarch64-gnu", "f100b0f44065e625f8ad5a722abd6c1702678dd372eae4872c8d47970a299cd2"),
    ("Darwin", "arm64"): ("macos-aarch64", "bbcc8959cbcad26cfc9ce5078b5d829b848e6e759322a004647a21dea25dd5c7"),
    ("Darwin", "x86_64"): ("macos-x86_64", "f62e7510da4ab96a2a273767af102a8a14d63e98c4cd962f1f0152df84f02cc2"),
}
SETTINGS = """online-mode=false
level-type=minecraft\\:flat
level-seed=1
gamemode=creative
allow-flight=true
spawn-protection=0
spawn-monsters=false
max-tick-time=-1
pause-when-empty-seconds=-1
"""
CACHE = pathlib.Path(os.environ.get("XDG_CACHE_HOME") or pathlib.Path.home() / ".cache") / "soulshale-plugin-tools"
START_SECONDS = 120
STOP_SECONDS = 60
END_SECONDS = 5
STARTED = []


def environment(**more):
    """Our own environment for a program of a trial, with `more`. The settings of the service are left out: whoever
    runs the trial may have those of a real one there, and only the trial itself says how its own is set."""
    return {name: value for name, value in os.environ.items() if not name.startswith("SOULPANEL_")} | more


def launch(command, **more):
    """Starts a program that ends with this script, and whatever the program starts with it."""
    if not STARTED:
        atexit.register(lambda: end(*STARTED))
    # A trial may start hundreds, more than the files it may have open.
    for old in STARTED:
        if old.stdin and old.poll() is not None:
            with contextlib.suppress(OSError):
                old.stdin.close()
    process = subprocess.Popen(command, start_new_session=True, **more)
    STARTED.append(process)
    return process


def end(*processes):
    """Asks them to end, and kills what is still there of them and their children after a while."""
    for process in processes:
        if process.poll() is None:
            process.terminate()
    last = time.monotonic() + END_SECONDS
    for process in processes:
        try:
            process.wait(max(0, last - time.monotonic()))
        except subprocess.TimeoutExpired:
            pass
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass


def end_all(number, _):
    end(*STARTED)
    sys.exit(128 + number)


for number in (signal.SIGTERM, signal.SIGHUP):
    signal.signal(number, end_all)


def fetch(url, name, sha256):
    """A file, downloaded once and checked."""
    file = CACHE / name
    if not file.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        print(f"downloading {url}", flush=True)
        with urllib.request.urlopen(url) as answer:
            content = answer.read()
        if hashlib.sha256(content).hexdigest() != sha256:
            sys.exit(f"{url}: another SHA-256 than expected")
        part = file.with_name(f"{name}.{os.getpid()}")
        part.write_bytes(content)
        part.chmod(0o755)
        part.replace(file)
    return file


def server_program():
    """The pinned release, or the program SOULSHALE names."""
    if own := os.environ.get("SOULSHALE"):
        return pathlib.Path(own).resolve()
    key = (platform.system(), platform.machine())
    if key not in BUILDS:
        sys.exit(f"no server build for {key}")
    build, sha256 = BUILDS[key]
    name = f"soulshale-{RELEASE}-mc{GAME}-{build}"
    url = f"https://github.com/hthoene/soulshale/releases/download/v{RELEASE}%2Bmc{GAME}/{name}"
    return fetch(url, name, sha256)


class Server:
    """A running server; its console output is kept in console.log and in `lines`, and what did not
    go as it should in `failed`. `env` is what it gets besides our own environment."""

    env = {}

    def start(self, name, files, console=False, wait=START_SECONDS):
        """In a folder with this name; `files` says what is copied into which folder below it."""
        self.folder = TARGET / "server" / name
        self.name, self.failed = name, []
        # Minecraft's data stays unpacked for the next start, everything else is new.
        for entry in self.folder.glob("*"):
            if entry.name != "cache":
                shutil.rmtree(entry) if entry.is_dir() else entry.unlink()
        for place, sources in files.items():
            (self.folder / place).mkdir(parents=True, exist_ok=True)
            for source in sources:
                if source.is_dir():
                    shutil.copytree(source, self.folder / place / source.name)
                else:
                    shutil.copy(source, self.folder / place)
        with socket.socket() as free:
            free.bind(("127.0.0.1", 0))
            self.port = 25565 if console else free.getsockname()[1]
        (self.folder / "eula.txt").write_text("eula=true\n")
        (self.folder / "server.properties").write_text(f"server-port={self.port}\n{SETTINGS}")
        self.run(console, wait)

    def run(self, console=False, wait=START_SECONDS):
        """Starts the program, again after a stop, with everything as it was left."""
        self.lines = []
        self.news = threading.Condition()
        # With a console it stays in the group of the terminal, for Ctrl+C.
        self.process = (subprocess.Popen if console else launch)(
            [server_program()],
            cwd=self.folder,
            env=environment(**self.env),
            stdin=None if console else subprocess.PIPE,
            stdout=None if console else subprocess.PIPE,
            stderr=None if console else subprocess.STDOUT,
            text=True,
            errors="replace",
        )
        if not console:
            threading.Thread(target=self.read, daemon=True).start()
            self.wait_for(r"Done \(", wait)

    def read(self):
        with self.process.stdout as said, open(self.folder / "console.log", "w") as log:
            for line in said:
                line = re.sub(r"\x1b\[[0-9;]*m", "", line.rstrip())
                print(line, file=log, flush=True)
                with self.news:
                    self.lines.append(line)
                    self.news.notify_all()

    def wait_for(self, pattern, seconds, start=0):
        """The first line from `start` on that matches."""

        def find():
            return next((l for l in self.lines[start:] if re.search(pattern, l)), None)

        with self.news:
            if self.news.wait_for(find, seconds):
                return find()
        self.process.kill()
        tail = "\n".join(self.lines[-30:])
        sys.exit(f"no line like {pattern!r} within {seconds} s:\n{tail}")

    def say(self, command):
        start = len(self.lines)
        self.process.stdin.write(command + "\n")
        self.process.stdin.flush()
        return start

    def expect(self, what, command, pattern, seconds=20):
        """Types a command until its answer fits: a plugin may still be starting. Goes on after a
        miss, so that one run shows all of them."""

        def find():
            return next((l for l in self.lines[start:] if re.search(pattern, l)), None)

        end, first = time.monotonic() + seconds, len(self.lines)
        while time.monotonic() < end:
            start = self.say(command)
            with self.news:
                if line := self.news.wait_for(find, 1) and find():
                    line = re.sub(r"^.*?(INFO|WARN|ERROR)\S*\s*", "", line)
                    return report("ok ", f"{self.name}: {what}:", line)
        self.failed.append(what)
        said = "\n     ".join(self.lines[first:][-8:])
        report("FAILED", f"{self.name}: {what}: no line like {pattern!r} in\n     {said}")

    def check(self, what, is_right, seen):
        """Something beside the console that has to be right."""
        if is_right:
            return report("ok ", f"{self.name}: {what}")
        self.failed.append(what)
        report("FAILED", f"{self.name}: {what}: {seen}")

    def kill(self):
        """Ends it as a power failure would."""
        self.process.kill()
        self.process.wait()

    def stop(self):
        self.process.stdin.write("stop\n")
        self.process.stdin.flush()
        try:
            code = self.process.wait(STOP_SECONDS)
        except subprocess.TimeoutExpired:
            self.process.kill()
            sys.exit(f"the server did not stop within {STOP_SECONDS} s")
        if code:
            sys.exit(f"the server ended with {code}, see {self.folder / 'console.log'}")


def report(*words):
    sys.stdout.write(" ".join(str(word) for word in words) + "\n")
    sys.stdout.flush()


def build(plugin, *kinds):
    """The packages of a plugin of this repository, such as `examples/shop`; `.` is SoulPanel."""
    if not os.environ.get("SKIP_BUILD"):
        for kind in kinds:
            env = os.environ | {"PLUGIN": plugin}
            subprocess.run([ROOT / "scripts/package.sh", f"--{kind}"], check=True, env=env)


if __name__ == "__main__":
    if sys.argv[1:] != ["run"]:
        sys.exit(__doc__)
    build(".", "native")
    server = Server()
    server.start("run", {"plugins": [ROOT / "dist" / f"{ID}.soul"]}, console=True)
    server.process.wait()
