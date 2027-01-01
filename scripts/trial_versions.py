#!/usr/bin/env python3
"""SoulPanel with parts of other versions, as people have them: the website is always the newest one,
while game servers and the plugins on them are older, or somebody runs an older website.

usage: trial_versions.py [plugin-<version> | site-<version> | pages-<version>-<version>] ...
                                                                   all without a name, --list lists them

- site-<version>     the published service with its website, and the plugin of this commit
- plugin-<version>   the service and the website of this commit, and the published plugin
- pages-…            SoulPanel of this commit with the pages of published plugins, by the versions of
                     SoulEdit and SoulGuard

Each opens a session, changes and saves, meets a conflict, and takes and gives a file. Everything is
built from this commit first, but for what is published: that is downloaded once. SKIP_BUILD=1 uses what
is there. PROFILE=trial builds the packages faster. Not part of any check. By starting the server you
accept Minecraft's EULA (https://aka.ms/MinecraftEULA).
"""

import gzip
import hashlib
import io
import json
import os
import platform
import re
import subprocess
import sys
import tarfile
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import trial
from bundle import DIST
from project import ROOT
from server import CACHE, fetch, report

# Every version that is out and still has to work with this one. Those of SoulPanel are not here: each
# release adds itself, with its section in CHANGELOG.md. Of the others one line is one server.
PAGES = [
    {"SoulEdit": "0.4.0", "SoulGuard": "0.5.0"},
]

OWNER = "hthoene"
IMAGE = f"{OWNER}/soulpanel"
MACHINE = {"x86_64": "amd64", "aarch64": "arm64"}.get(platform.machine(), platform.machine())


def released():
    """The versions of SoulPanel before the one this commit is, or will be."""
    return re.findall(r"^## (\S+)", (ROOT / "CHANGELOG.md").read_text(), re.MULTILINE)[1:]


def get(url, **headers):
    request = urllib.request.Request(url)
    for name, value in headers.items():
        # Not handed on to where a registry sends us for the content.
        request.add_unredirected_header(name, value)
    with urllib.request.urlopen(request, timeout=60) as answer:
        return answer.read()


def package(name, version):
    """The package of a release on GitHub."""
    file = f"{name.lower()}.soul"
    kept = f"{name.lower()}-{version}.soul"
    if (CACHE / kept).exists():
        return CACHE / kept
    url = f"https://github.com/{OWNER}/{name}/releases/download/v{version}"
    sums = dict(reversed(line.split()) for line in get(f"{url}/SHA256SUMS").decode().splitlines())
    return fetch(f"{url}/{file}", kept, sums[file])


def program(version):
    """The service of a release, with its website in it: the only file of its image."""
    kept = CACHE / f"soulpanel-service-{version}-{MACHINE}"
    if kept.exists():
        return kept
    print(f"downloading ghcr.io/{IMAGE}:{version}", flush=True)
    token = json.loads(get(f"https://ghcr.io/token?scope=repository:{IMAGE}:pull"))["token"]

    def ask(kind, reference, accept="*/*"):
        content = get(f"https://ghcr.io/v2/{IMAGE}/{kind}/{reference}", Authorization=f"Bearer {token}", Accept=accept)
        if reference.startswith("sha256:") and hashlib.sha256(content).hexdigest() != reference[7:]:
            sys.exit(f"{IMAGE}: {reference} is not what the registry has sent")
        return content

    machines = json.loads(ask("manifests", version, "application/vnd.oci.image.index.v1+json"))["manifests"]
    own = next(one for one in machines if one["platform"]["architecture"] == MACHINE)
    layers = json.loads(ask("manifests", own["digest"], own["mediaType"]))["layers"]
    layer = gzip.decompress(ask("blobs", layers[-1]["digest"]))
    with tarfile.open(fileobj=io.BytesIO(layer)) as files:
        content = files.extractfile("soulpanel-service").read()
    CACHE.mkdir(parents=True, exist_ok=True)
    part = kept.with_name(f"{kept.name}.{os.getpid()}")
    part.write_bytes(content)
    part.chmod(0o755)
    part.replace(kept)
    return kept


class Patient(trial.Browser):
    """Asks for a page again whose plugin has not answered in time, as its button offers. SoulPanel 0.1.0
    gives a plugin one second, and a machine under load can take longer. What stays like that fails as ever."""

    LATE = "[...document.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Try again' && /not answer(ed)? (yet|in time)|cannot say which pages/.test(b.parentElement.innerText))"

    def order(self, **order):
        if "until" not in order:
            return super().order(**order)
        end = time.monotonic() + trial.SECONDS * 2
        while time.monotonic() < end:
            found = super().order(until=f"({order['until']}) || !!{self.LATE}")
            if super().order(see=f"!!({order['until']})"):
                return found
            report("     ", "the plugin was late, the page is asked for again")
            super().order(see=f"{self.LATE}?.click()")
        return super().order(**order)


class Versions(trial.Trial):
    def __init__(self, name, *more, panel=None, program=None):
        if panel:
            self.kind_of_browser = Patient
        super().__init__(panel or DIST / "soulpanel.soul", DIST / "shop.soul", f"versions-{name}", *more, program=program)

    def files(self):
        """A list comes in, and goes out again with what was in it."""
        browser = self.browser
        browser.go("shop", "animals")
        field = "document.querySelector('.sp-files input[type=file]')"
        browser.order(until=f"!!{field}")
        text = "name,kind,weight\nleo,lion,207\nnew,lion,3\n"
        browser.order(
            see=f"""(() => {{
                const field = {field}, chosen = new DataTransfer();
                chosen.items.add(new File([{json.dumps(text)}], 'list.csv'));
                field.files = chosen.files;
                field.dispatchEvent(new Event('change', {{ bubbles: true }}));
            }})()"""
        )
        plan = "document.querySelector('.sp-plan')"
        self.check("what a file would do", browser.shows("2 animals, 1 new, 1 change", plan))
        browser.press("Import animals")
        self.check("the file is taken", browser.shows("2 animals are there", plan))
        self.check("the table has what was in it", browser.shows("207", "document.querySelector('main table')"), browser.text())

        browser.order(see="{ const make = URL.createObjectURL; URL.createObjectURL = (file) => { file.text().then((text) => window.given = text); return make.call(URL, file); }; }")
        browser.press("Export animals")
        self.check("a file is given", browser.shows("saved by your browser"))
        given = browser.order(until="window.given")
        self.check("with everything in it", {"name,kind,weight", "leo,lion,207", "new,lion,3"} <= set(given.splitlines()), given)

    def souledit(self):
        browser, server = self.browser, self.server
        file = next(server.folder.glob("plugins/**/souledit/config.toml"))
        place, path = ("souledit", "settings"), "brush.max-waiting"
        line = lambda: re.search(r"(?ms)^\[brush\].*?^(max-waiting = \d+)", file.read_text())[1]
        browser.change(*place, **{path: 7})
        self.check("SoulEdit saves a setting", browser.saves("souledit"))
        self.check("which is in its file", line() == "max-waiting = 7", line())
        browser.change(*place, **{path: 9})
        file.write_text(file.read_text().replace("max-waiting = 7", "max-waiting = 8"))
        server.say("souledit reload")
        self.check("SoulEdit: somebody else is faster", browser.shows("needs your decision"))
        browser.press("Take theirs")
        self.check("SoulEdit: theirs is taken", browser.becomes(*place, path, value="8"))

    def soulguard(self):
        browser, server = self.browser, self.server
        server.expect("a region", "rg define inn -w world -b 0,60,0,9,70,9", "is a region now")
        place = ("soulguard", "regions", "minecraft%3Aoverworld%20inn")
        browser.change(*place, priority=5)
        self.check("SoulGuard saves a region", browser.saves("soulguard"))
        server.expect("the game has it", "rg info inn -w world", r"[Pp]riority\D*5")
        browser.change(*place, priority=6)
        server.expect("somebody else changes it", "rg setpriority inn 9 -w world", "9")
        self.check("SoulGuard: somebody else is faster", browser.shows("needs your decision"))
        browser.press("Take theirs")
        self.check("SoulGuard: theirs is taken", browser.becomes(*place, "priority", value="9"))


def pairs():
    """What is tried, by its name: the plugins besides the shops, and what else is not of this commit."""
    found = {}
    for version in released():
        found[f"site-{version}"] = lambda version=version: ([], {"program": program(version)})
        found[f"plugin-{version}"] = lambda version=version: ([], {"panel": package("SoulPanel", version)})
    for line in PAGES:
        found["-".join(["pages", *line.values()])] = lambda line=line: ([package(*one) for one in line.items()], {})
    return found


def main(names):
    known = pairs()
    if names == ["--list"]:
        return print(*known, sep="\n")
    if set(names) - set(known):
        sys.exit(__doc__)
    names = names or list(known)
    trial.prepare()
    if len(names) == 1:
        more, others = known[names[0]]()
        one = Versions(names[0], *more, **others)
        parts = [one.beginning, one.door, one.saving, one.files]
        return one.run(*parts, *([one.souledit, one.soulguard] if more else []))

    # Each with a server of its own, three at a time.
    def apart(name):
        env = os.environ | {"SKIP_BUILD": "1"}
        done = subprocess.run([sys.executable, __file__, name], env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        report(f"---- {name}\n{done.stdout}")
        return name if done.returncode else None

    with ThreadPoolExecutor(3) as pool:
        failed = [name for name in pool.map(apart, names) if name]
    sys.exit(f"failed: {', '.join(failed)}" if failed else 0)


if __name__ == "__main__":
    main(sys.argv[1:])
