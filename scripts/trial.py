#!/usr/bin/env python3
"""SoulPanel as people use it: a real game server with a player, the real service and a browser.
Two plugins have pages: `examples/shop`, and a copy of it with the id `zoo`.

usage: trial.py

Builds everything first; SKIP_BUILD=1 uses what is there. PROFILE=trial builds the packages faster.
CHROMIUM names the browser if none is in the path; BROWSER=firefox or webkit takes one of Playwright,
whose package playwright-core PLAYWRIGHT names. By starting the server you accept Minecraft's EULA
(https://aka.ms/MinecraftEULA).
"""

import json
import os
import pathlib
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import zipfile

from project import ROOT, TARGET
from bundle import DIST
from server import Server, build, end, environment, launch, report

PLAYER = TARGET / "player/debug/player"
SERVICE = TARGET / "debug/soulpanel-service"
SITE = ROOT / "site"
SECONDS = 15
# What only this run needs, so that several can run side by side.
TARGET.mkdir(parents=True, exist_ok=True)
OWN = tempfile.TemporaryDirectory(prefix="trial-", dir=TARGET)


def prepare():
    """Everything the trial needs, side by side as far as it does not use the same tool."""
    if os.environ.get("SKIP_BUILD"):
        return
    site = launch(["bash", "-c", ". scripts/site-env.sh && npm run --silent build"], cwd=ROOT)
    build(".", "native")
    build("examples/shop", "native")
    subprocess.run(["cargo", "build", "--quiet", "--locked", "-p", "soulpanel-service"], cwd=ROOT, check=True)
    manifest = ROOT / "scripts/player/Cargo.toml"
    player = ["cargo", "build", "--quiet", "--locked", "--manifest-path", manifest, "--target-dir", TARGET / "player"]
    subprocess.run(player, check=True)
    if site.wait():
        sys.exit("the site cannot be built")


def copy_of(package, plugin):
    """The same plugin under another id."""
    copy = pathlib.Path(OWN.name, f"{plugin}.soul")
    with zipfile.ZipFile(package) as old, zipfile.ZipFile(copy, "w") as new:
        for entry in old.infolist():
            content = old.read(entry)
            if entry.filename == "plugin.toml":
                text = content.decode().replace('id = "shop"', f'id = "{plugin}"')
                content = text.replace('name = "Shop"', f'name = "{plugin.title()}"').encode()
            new.writestr(entry, content)
    return copy


class Program:
    """A program whose lines are kept, and can be waited for."""

    def __init__(self, *command, **more):
        pipes = {"stdin": subprocess.PIPE, "stdout": subprocess.PIPE, "stderr": subprocess.STDOUT}
        self.process = launch(list(command), text=True, **pipes, **({"env": environment()} | more))
        self.lines, self.news = [], threading.Condition()
        threading.Thread(target=self.read, daemon=True).start()

    def read(self):
        with self.process.stdout as said:
            for line in said:
                with self.news:
                    self.lines.append(line.rstrip())
                    self.news.notify_all()

    def say(self, line):
        start = len(self.lines)
        self.process.stdin.write(line + "\n")
        self.process.stdin.flush()
        return start

    def wait_for(self, find, start=0, seconds=SECONDS):
        """What `find` makes of the first line it finds something in."""

        def look():
            return next((found for line in self.lines[start:] if (found := find(line))), None)

        with self.news:
            return self.news.wait_for(look, seconds) and look()

    def leave(self):
        self.process.stdin.close()
        self.process.wait(10)


def plain(component):
    """The words of a text component."""
    if isinstance(component, str):
        return component
    if isinstance(component, list):
        return "".join(map(plain, component))
    return component.get("text", "") + plain(component.get("extra", []))


class Player(Program):
    """Somebody in the game."""

    def __init__(self, server, name, *language):
        super().__init__(PLAYER, str(server.port), name, *language)
        self.name, self.typed, self.since = name, 0, time.monotonic()
        if not self.wait_for(lambda line: line == "ready"):
            sys.exit(f"{name} does not get into the game: {self.lines}")

    def say(self, line):
        """Slower if it has to: the server sends away who types more than ten commands at once, and
        forgets one in a second."""
        now = time.monotonic()
        self.typed, self.since = max(0, self.typed - (now - self.since)) + 1, now
        if self.typed > 8:
            time.sleep(self.typed - 8)
        return super().say(line)

    def hears(self, pattern, start=0, seconds=SECONDS):
        def find(line):
            if line.startswith("chat "):
                text = plain(json.loads(line.removeprefix("chat ")))
                return re.search(pattern, text) and text
            return None

        return self.wait_for(find, start, seconds)

    def types(self, command, pattern):
        """Types a command and gives the line that fits, or everything that came instead."""
        start = self.say(command)
        return self.hears(pattern, start) or f"NOTHING LIKE {pattern!r}: {self.lines[start:]}"

    def opens(self, command="soulpanel"):
        """The link the game shows."""
        start = self.say(command)
        found = self.wait_for(lambda line: re.search(r'https?://localhost[^"\\ ]*#[^"\\ ]+', line), start)
        return found.group() if found else sys.exit(f"no link: {self.lines[start:]}")


class Browser(Program):
    """A page in Chromium, or in one of the browsers of Playwright by its name there."""

    def __init__(self, kind=None):
        chromium = os.environ.get("CHROMIUM") or shutil.which("chromium") or shutil.which("google-chrome")
        kind = kind or os.environ.get("BROWSER") or chromium or sys.exit("no Chromium")
        super().__init__("node", ROOT / "scripts/browser.ts", kind)
        self.complaints = []
        if not self.wait_for(lambda line: "ready" in line):
            sys.exit(f"no browser: {self.lines}")

    def order(self, **order):
        start = self.say(json.dumps(order))
        answer = json.loads(self.wait_for(lambda line: line.startswith("{") and line, start, 40) or '{"failed": "no answer"}')
        # Chromium also gives advice, such as to put a field for a password into a form.
        self.complaints += [one for one in answer.get("complaints", []) if '"level":"verbose"' not in one]
        if "failed" in answer:
            raise RuntimeError(answer["failed"])
        return answer.get("is")

    def shows(self, text, among="document.body"):
        """Waits until this can be read there, in however many lines."""
        self.order(until=f"{among}.innerText.replace(/\\s+/g, ' ').includes({json.dumps(text)})")
        return True

    def until_gone(self, text):
        self.order(until=f"!document.body.innerText.includes({json.dumps(text)})")

    def text(self):
        return self.order(see="document.body.innerText")

    def press(self, text):
        """The last button or link with this text: that of a dialog is behind the others."""
        among = "[...document.querySelectorAll('button, a')]"
        fits = f"{among}.findLast((b) => b.innerText.trim().startsWith({json.dumps(text)}) && !b.disabled)"
        self.order(until=f"!!{fits}")
        self.order(see=f"{fits}.click()")

    def go(self, *place):
        self.order(see=f"location.hash = '#/{'/'.join(place)}'")

    def field(self, place, path):
        row = f"[id^='field:{place[0]}:{place[1]}'][id$=':{path}-row']"
        self.order(until=f"!!document.querySelector({json.dumps(row)})")
        return row

    def change(self, *place, **values):
        """Goes to a page and types new values."""
        self.go(*place)
        for path, value in values.items():
            path = path.replace("_", "-")
            row = self.field(place, path)
            self.order(type=str(value), into=f"{row} input, {row} textarea")

    def value(self, *place):
        *place, path = place
        self.go(*place)
        row = self.field(place, path)
        return self.order(see=f"document.querySelector({json.dumps(row)}).querySelector('input, textarea').value")

    def becomes(self, *place, value):
        """Waits until a field shows this, such as after its plugin was gone."""
        *place, path = place
        self.go(*place)
        row = self.field(place, path)
        shown = f"document.querySelector({json.dumps(row)})?.querySelector('input, textarea')?.value"
        self.order(until=f"{shown} === {json.dumps(value)}")
        return True

    def chooses(self, *names):
        """Selects these rows of the table that is open."""
        self.press("Select")
        for name in names:
            box = f"document.querySelector('input[aria-label=\"Select {name}\"]')"
            self.order(until=f"!!{box}")
            self.order(see=f"{box}.click()")

    def save(self):
        self.press("Review and save")
        self.press("Save ")

    def saves(self, *places):
        """Saves and waits until everything is on the disk."""
        self.save()
        return self.shows(f"Saved {', '.join(places)}", "document.querySelector('.sp-bar-place')")


def service(port, program=None, **settings):
    """Ours with our website, or another `program` with the one that is in it."""
    env = environment(**settings) | {"SOULPANEL_LISTEN": f"127.0.0.1:{port}"}
    if not program:
        site = pathlib.Path(OWN.name, "site")
        shutil.rmtree(site, ignore_errors=True)
        shutil.copytree(SITE / "dist", site / "1")
        env["SOULPANEL_SITE"] = str(site)
    started = Program(program or SERVICE, env=env)
    if not started.wait_for(lambda line: "SoulPanel service" in line):
        sys.exit(f"no service: {started.lines}")
    return started


def free_port():
    with socket.socket() as free:
        free.bind(("127.0.0.1", 0))
        return free.getsockname()[1]


class Trial:
    kind_of_browser = Browser

    def __init__(self, package, shop, folder, *more, program=None, **env):
        """`more` are other plugins, `program` another service, `env` is for the server."""
        self.port = free_port()
        self.service = service(self.port, program)
        self.server = Server()
        self.server.env = env
        self.server.start(folder, {"plugins": [package, shop, copy_of(shop, "zoo"), *more]})
        self.browser = self.kind_of_browser()
        self.mia = Player(self.server, "Mia")

    def check(self, what, is_right, seen=None):
        self.server.check(what, is_right, seen)

    def hears(self, what, said, pattern):
        self.check(what, re.search(pattern, said) and not said.startswith("NOTHING"), said)

    def enter(self, command="soulpanel", again=False):
        """Opens a session and lets the browser in: a new one, or `again` the one there is."""
        link = self.mia.opens(command)
        if again:
            self.browser.order(see=f"location.href = {json.dumps(link)}")
        else:
            self.browser.order(open=link)
        self.browser.shows("Type this in the game")
        code = re.search(r"yes (\d{6})", self.browser.text()).group(1)
        self.mia.say(f"soulpanel yes {code}")
        self.browser.shows("Overview")

    def operator(self):
        """Makes Mia one, and waits until the server lets them type what only operators may."""
        self.server.expect("an operator", "op Mia", "Mia a server op|Nothing changed")
        end = time.monotonic() + SECONDS
        while "session" not in (said := self.mia.types("soulpanel sessions", "session|Unknown")) and time.monotonic() < end:
            time.sleep(0.2)
        self.check(f"the right counts within {SECONDS} s", "session" in said and not said.startswith("NOTHING"), said)

    def beginning(self):
        server, mia = self.server, self.mia
        found = [line for line in server.lines if "opens the panel at https://" in line or "for a website of your own" in line]
        self.check("the first start names the website and how to have another", len(found) == 2, found)
        settings = server.folder / "plugins/soulpanel/config.toml"
        text = settings.read_text()
        text, count = re.subn(r'(?m)^address = ".*"', f'address = "http://localhost:{self.port}"', text, count=1)
        self.check("the settings have an address", count == 1, text)
        settings.write_text(text.replace("look-seconds = 10", "look-seconds = 1"))
        server.expect("the address counts", "soulpanel reload", "read again|loaded|Settings")
        server.expect("both plugins are found", "soulpanel status", "Plugins with pages: shop.*zoo")
        self.hears("nothing for others than operators", mia.types("soulpanel", "."), "Unknown|permission|not")
        self.operator()

    def door(self):
        browser, mia = self.browser, self.mia
        browser.order(open=mia.opens())
        self.check("the browser shows a code", browser.shows("Type this in the game"))
        code = re.search(r"yes (\d{6})", browser.text()).group(1)
        self.hears("the game says that a browser waits", mia.hears("waits. If it is yours") or "", "waits")
        wrong = "000000" if code != "000000" else "111111"
        self.hears("a wrong code", mia.types(f"soulpanel yes {wrong}", "Attempts left"), "left: 2")
        self.hears("the right code", mia.types(f"soulpanel yes {code}", "is in"), "It can do what you can")
        self.check("the overview", browser.shows("Overview") and browser.shows("zoo"))
        self.hears("the browser in the list", mia.types("soulpanel sessions", "Mia"), "Chrom")
        browser.order(see="location.reload()")
        self.check("reloading the page needs no new code", browser.shows("zoo"))

    def saving(self):
        browser, mia = self.browser, self.mia
        browser.change("shop", "settings", price=20)
        self.check("a dozen with the typed price", browser.shows("240 coins") and browser.shows("not saved yet"), browser.text())
        browser.change("zoo", "settings", price=30, name="Little zoo")
        self.check("saved in two plugins", browser.saves("shop", "zoo"))
        self.hears("the game says so", mia.hears("saved from the browser") or "", "Price|price")
        values = [browser.value(plugin, "settings", "price") for plugin in ("shop", "zoo")]
        self.check("the values", values == ["20", "30"], values)

        for plugin in ("shop", "zoo"):
            browser.change(plugin, "settings", price=40)
            self.server.expect(f"{plugin}: somebody else is faster", f"{plugin} price 50", "price is set")
            self.check(f"{plugin}: the page sees it by itself", browser.shows("needs your decision"))
            self.check(f"{plugin}: the other value is there", browser.shows("50"))
            browser.press("Discard")

        browser.change("shop", "settings", name="closed")
        browser.save()
        self.check("a refusal with its reason", browser.shows("has no customers"))
        self.check("what was typed stays", browser.value("shop", "settings", "name") == "closed")
        browser.press("Discard")

    def power(self):
        browser, mia = self.browser, self.mia
        browser.change("shop", "settings", command="op Tom")
        start = len(mia.lines)
        browser.save()
        self.hears("the game asks", mia.hears("gives power over the server", start) or "", "Chrom")
        self.check("the page says so", browser.shows("asks you in the game"))
        self.hears("the new value in the question", mia.hears("op Tom", start) or "", "op Tom")
        mia.say("soulpanel refuse")
        self.check("a no", browser.shows("not saved"))
        self.server.expect("nothing has happened", "soulpanel log", r"nobody agreed in the game.*command = .op Tom")
        start = len(mia.lines)
        browser.save()
        mia.hears("gives power over the server", start)
        mia.say("soulpanel allow")
        self.check("a yes", browser.shows("Saved shop"))

    def table(self):
        browser = self.browser
        browser.go("shop", "animals")
        self.check("the table", browser.shows("leo") and browser.shows("zebra") and browser.shows("190"))
        browser.go("shop", "animals?is.kind=ape")
        browser.shows("max")
        self.check("a filter", browser.shows("1 animal") and "zoe" not in browser.text(), browser.text())
        browser.change("shop", "animals", "leo", weight=205)
        self.check("an object is changed", browser.saves("shop"))
        browser.go("shop", "animals")
        self.check("the row is as it is now", browser.shows("205"))
        browser.chooses("leo", "max")
        browser.press("Feed")
        self.check("the page says which are fed", browser.shows("leo and max", "document.querySelector('dialog[open]')"))
        browser.press("Feed")
        self.check("and that it was done to them", browser.shows("done to 2 animals"), browser.text())
        self.check("the rows show it", browser.shows("206"), browser.text())

    def breaks(self):
        browser, mia = self.browser, self.mia
        browser.change("shop", "settings", price=21)
        self.service.process.kill()
        self.service.process.wait()
        self.service = service(self.port)
        self.check("goes on after a restart of the service", browser.saves("shop"))

        browser.change("shop", "settings", price=22)
        mia.leave()
        self.server.wait_for("Mia lost connection", 10)
        browser.save()
        self.check("nothing is changed while nobody can be asked", browser.shows("not saved"), browser.text())
        self.check("with the reason", browser.shows("in the game"), browser.text())
        self.mia = Player(self.server, "Mia")
        self.check("and it is once they are back", browser.saves("shop"))

    def crash(self):
        browser, server = self.browser, self.server
        browser.change("zoo", "settings", writing_seconds=30)
        browser.save()
        browser.shows("in force, being written")
        browser.go("shop", "settings")
        server.expect("writes quickly again", "zoo writing-seconds 0", "is set")
        browser.shows("Saved zoo")
        server.expect("writes slowly again", "zoo writing-seconds 600", "is set")
        for plugin in ("shop", "zoo"):
            browser.change(plugin, "settings", price=77)
        browser.save()
        browser.shows("in force, being written")
        opens = server.folder / "plugins/soulpanel/open.jsonl"
        self.check("an open save is on the disk", '"zoo"' in opens.read_text(), opens.read_text())
        server.kill()
        server.run()
        server.expect("the log says how it ended", "soulpanel log", "shop: The server stopped meanwhile. It was saved. · settings: price = 77")
        server.expect("and that zoo has lost it", "soulpanel log zoo", "zoo: The server stopped before this was on the disk. It was not changed. · settings: price = 77")
        said = [line for file in (server.folder / "plugins/soulpanel/log").iterdir() for line in file.read_text().splitlines()]
        looked = [line for line in said if "looked-up" in line and "price = 77" in line]
        self.check("each is looked up once", len(looked) == 2, looked)
        self.check("no save is open any more", not opens.exists() or not opens.read_text().strip(), opens.exists() and opens.read_text())
        self.mia = Player(server, "Mia")
        self.enter()
        values = [browser.value(plugin, "settings", "price") for plugin in ("shop", "zoo")]
        self.check("what is on the disk counts", values[0] == "77" and values[1] != "77", values)

    def ends(self):
        browser, mia, server = self.browser, self.mia, self.server
        browser.change("shop", "settings", price=91)
        self.hears("the end in the game", mia.types("soulpanel end", "ended"), "ended")
        self.check("the page is over", browser.shows("type this in the game"), browser.text())
        self.enter(again=True)
        # Beside the page, which is there first.
        self.check("the next link brings back what was typed", browser.becomes("shop", "settings", "price", value="91"))
        self.check("and it can be saved", browser.saves("shop"))
        server.say("deop Mia")
        self.check("without the rights it is over at once", browser.shows("type this in the game"), browser.text())
        self.operator()
        self.enter("soulpanel shop")
        self.check("a session for one plugin", "zoo" not in browser.text(), browser.text())
        mia.say("soulpanel end")
        browser.shows("type this in the game")
        self.enter()
        server.expect("a plugin goes", "soulshale plugins disable zoo", "is disabled|disabled")
        self.check("and its pages with it", browser.shows("1 plugin of"))
        server.expect("and comes back", "soulshale plugins enable zoo", "is enabled|enabled")
        self.check("with its pages", browser.shows("2 plugins of"))
        server.expect("the emergency stop", "soulpanel stop", "Everything is ended")
        self.check("ends the page", browser.shows("type this in the game"), browser.text())
        self.hears("nobody gets in", mia.types("soulpanel", "stopped"), "Only the console")
        self.hears("not even an operator starts it", mia.types("soulpanel start", "console"), "Only the console")
        server.expect("started again", "soulpanel start", "can be opened again")
        self.enter()
        mia.say("soulpanel end")
        browser.shows("type this in the game")
        time.sleep(1.5)
        threads = pathlib.Path(f"/proc/{server.process.pid}/task").glob("*/comm")
        names = [name for path in threads if (name := path.read_text().strip()).startswith("soulpanel") and "help" not in name]
        self.check("no thread is left of a session", not names, names)
        self.enter()

    def restart(self):
        browser, server = self.browser, self.server
        browser.change("shop", "settings", price=88)
        server.stop()
        self.check("the page says that the server is gone", browser.shows("The connection to your server is lost"))
        server.run()
        self.mia = Player(server, "Mia")
        browser.until_gone("The connection to your server is lost")
        self.check("the session goes on without a new link", browser.value("shop", "settings", "price") == "88")
        self.check("and is saved", browser.saves("shop"))

    def run(self, *parts):
        parts = parts or [
            self.beginning, self.door, self.saving, self.power, self.table, self.breaks, self.crash,
            self.restart, self.ends,
        ]  # fmt: skip
        try:
            for part in parts:
                begin = time.monotonic()
                part()
                report("   ", f"{part.__name__}: {time.monotonic() - begin:.1f} s")
            self.server.stop()
            self.check("no complaints of the page", not self.browser.complaints, self.browser.complaints)
            bad = [line for line in self.server.lines if re.search(r"panicked|leaked| ERROR ", line)]
            self.check("nothing bad in the log", not bad, bad)
        except RuntimeError as error:
            self.server.failed.append(str(error))
            report("FAILED", error, "\nserver:", *self.server.lines[-15:], "\nplayer:", *self.mia.lines[-8:])
        finally:
            for program in (self.service, self.mia, self.server):
                program.process.kill()
            end(self.browser.process)
        if self.server.failed:
            sys.exit(f"FAILED: {self.server.failed}")
        print("all well")


if __name__ == "__main__":
    if sys.argv[1:]:
        sys.exit(__doc__)
    prepare()
    Trial(DIST / "soulpanel.soul", DIST / "shop.soul", "trial").run()
