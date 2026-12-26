#!/usr/bin/env python3
"""Whether SoulPanel is safe and keeps its word: what `trial.py` has no time for.

usage: safety.py [browsers | strangers | rights | disk | kills] ...     all of them without a name

- browsers    the way of a session in Chromium, Firefox and WebKit, behind Caddy and nginx, and what
              the service holds of it. Needs PLAYWRIGHT, the folder of the package playwright-core
              with its browsers, and both proxies (CADDY and NGINX name them)
- strangers   whoever else has the link
- rights      a page that sends what it must not, and a permission plugin that forbids
- disk        a full disk, a file changed by hand, two saves at once, plugins that go meanwhile
- kills       the server killed at every access to the disk of two saves, and at random moments. KILLS
              takes some of them, such as 1-60 or 61-, so that parts can run side by side or in turn

Builds everything first; SKIP_BUILD=1 uses what is there. PROFILE=trial builds the packages faster.
Not part of any check: it takes about 15 minutes. By starting the server you accept Minecraft's
EULA (https://aka.ms/MinecraftEULA).
"""

import base64
import json
import os
import pathlib
import random
import re
import shutil
import subprocess
import sys
import time

import trial
from bundle import DIST
from project import ROOT, TARGET
from server import build, end, report
from trial import Browser, Player, Program, Trial, free_port

WORK = TARGET / "safety"
PART = os.environ.get("KILLS", "")


def decoded(data):
    """CBOR, as far as a plugin writes it."""

    def one(at):
        kind, short = data[at] >> 5, data[at] & 31
        at += 1
        if kind == 7:
            return {20: False, 21: True, 22: None}[short], at
        size = 0 if short < 24 else 1 << (short - 24)
        number = int.from_bytes(data[at : at + size]) if size else short
        at += size
        if kind in (2, 3):
            content = data[at : at + number]
            return content.decode() if kind == 3 else content, at + number
        if kind < 2:
            return number if kind == 0 else -1 - number, at
        parts = []
        for _ in range(number * (kind - 3)):
            part, at = one(at)
            parts.append(part)
        return parts if kind == 4 else dict(zip(parts[::2], parts[1::2])), at

    return one(0)[0]


class Stranger(Program):
    """A browser that keeps to no rule."""

    def __init__(self, link, can=""):
        super().__init__("node", ROOT / "scripts/stranger.ts", link, env=os.environ | {"CAN": can})
        self.asked = 0

    def heard(self):
        return [json.loads(line) for line in self.lines if line.startswith("{")]

    def told(self):
        return [one["body"] for one in self.heard() if one.get("kind") == "news"]

    def hears(self, fits, seconds=15):
        """The first thing it hears that fits."""

        def find(line):
            one = json.loads(line) if line.startswith("{") else {}
            return one if fits(one) else None

        return self.wait_for(find, 0, seconds)

    def code(self):
        found = self.hears(lambda one: one.get("body", {}).get("news") == "code")
        return found and found["body"]["code"]

    def end(self):
        found = self.hears(lambda one: one.get("body", {}).get("news") == "end")
        return found and found["body"]["reason"]

    def sends(self, question):
        """Its number."""
        self.say(json.dumps(question))
        self.asked += 1
        return self.asked

    def answer(self, number, seconds=15):
        """What the game server says to this question."""
        found = self.hears(lambda one: one.get("kind") == "answer" and one.get("number") == number, seconds)
        return found and found["body"]

    def asks(self, ask, **more):
        return self.answer(self.sends({"ask": ask} | more))

    def values(self, plugin="shop", page="settings", **more):
        return self.asks("page", plugin=plugin, page=page, **more)["values"]

    def saves(self, *changes, id=None):
        """Slower if it has to: only so many saves are taken in a time."""
        while True:
            answer = self.answer(self.sends(save(*changes, id=id)))
            if "These were many saves" not in json.dumps(answer):
                return answer
            time.sleep(1)


def save(*changes, id=None):
    return {"ask": "save", "id": id or os.urandom(8).hex(), "changes": list(changes)}


def change(value, version, path="price", plugin="shop", page="settings", **more):
    return {"plugin": plugin, "page": page, "set": {path: {"value": value, "version": version}}} | more


def results(answer):
    """What became of a save: {plugin: result}, or why there is none."""
    if not answer or "plugins" not in answer:
        return answer and answer.get("refused")
    return {one["plugin"]: one["result"] for one in answer["plugins"]}


class Safety(Trial):
    def __init__(self, name, *more, **env):
        super().__init__(DIST / "soulpanel.soul", DIST / "shop.soul", f"safety-{name}{PART}", *more, **env)
        self.programs, self.where = [], f"http://localhost:{self.port}"
        self.file_of_faults = pathlib.Path(env.get("FAULT", os.devnull))
        self.plugins = self.server.folder / "plugins"
        self.settings = self.plugins / "soulpanel/config.toml"
        self.server.wait_for("name the address of its website", 10)
        self.set(address=self.where)
        text = self.settings.read_text().replace("look-seconds = 10", "look-seconds = 1")
        if name in ("disk", "kills"):
            text = re.sub(r"saves-a-minute = \d+", "saves-a-minute = 600", text)
        self.settings.write_text(text)
        self.expect("soulpanel reload", "read again|loaded|Settings")
        self.expect("op Mia", "Mia a server op")

    def set(self, **values):
        text = self.settings.read_text()
        for name, value in values.items():
            text = re.sub(rf'^{name} = ".*"', f'{name} = "{value}"', text, count=1, flags=re.M)
        self.settings.write_text(text)

    def expect(self, command, pattern):
        """A command that only prepares something."""
        start = len(self.server.lines)
        self.server.say(command)
        if not self.server.wait_for(pattern, 15, start):
            raise RuntimeError(f"{command}: {self.server.lines[start:]}")

    def opens(self, player=None):
        """A link; the session before is ended for it."""
        player = player or self.mia
        player.say("soulpanel end")
        time.sleep(0.3)
        return player.opens()

    def stranger(self, link=None):
        """Somebody with this link; without one, who was let in."""
        found = Stranger(link or self.opens())
        self.programs.append(found)
        if not link:
            self.mia.say(f"soulpanel yes {found.code()}")
            if not found.hears(lambda one: one.get("body", {}).get("news") == "open"):
                raise RuntimeError(f"it is not let in: {found.lines}")
        return found

    def another(self, kind=None):
        browser = Browser(kind)
        self.programs.append(browser)
        return browser

    def file(self, plugin="shop"):
        """What is on the disk, as {path: value}."""
        path = self.plugins / plugin / "shop.cbor"
        if not path.exists():
            return {"price": 10, "name": "Corner shop", "command": "say Sold!", "animals": ["leo", "max", "zoe"]}
        everything = decoded(path.read_bytes())
        values = {name: pair[0] for name, pair in everything["settings"].items()}
        return values | {"animals": sorted(everything["animals"])}

    def animals(self):
        """What is on the disk of each animal, as {name: {path: value}}."""
        everything = decoded((self.plugins / "shop/shop.cbor").read_bytes())
        return {name: {path: pair[0] for path, pair in held.items()} for name, held in everything["animals"].items()}

    def journal(self):
        files = sorted((self.plugins / "soulpanel/log").glob("*.jsonl"))
        lines = [line for file in files for line in file.read_text().splitlines()]
        return [json.loads(line) for line in lines if line.startswith("{") and line.endswith("}")]

    def is_open(self):
        path = self.plugins / "soulpanel/open.jsonl"
        return path.exists() and path.read_text().strip()

    def comes_back(self):
        """The server after its end, and the player."""
        self.server.process.wait(60)
        self.server.run()
        self.mia = Player(self.server, "Mia")

    def run(self, *parts):
        try:
            super().run(*parts)
        finally:
            end(*(program.process for program in self.programs))

    # ---- browsers

    def proxies(self):
        """Caddy and nginx with the files of deploy/: {name: (address, program)}. Their authorities
        are made known to the game server."""
        folder = WORK / "proxies"
        shutil.rmtree(folder, ignore_errors=True)
        folder.mkdir(parents=True)
        found = {}

        port = free_port()
        text = (ROOT / "deploy/Caddyfile").read_text().replace("{$DOMAIN:panel.example.org}", f"https://localhost:{port}")
        # For the certificate of localhost Caddy is its own authority.
        options = "{\n\tadmin off\n\tskip_install_trust\n\tauto_https disable_redirects\n}\n"
        (folder / "Caddyfile").write_text(options + text)
        env = os.environ | {"SERVICE": f"127.0.0.1:{self.port}"}
        env |= {"XDG_DATA_HOME": str(folder), "XDG_CONFIG_HOME": str(folder)}
        program = Program(os.environ.get("CADDY", "caddy"), "run", "--config", folder / "Caddyfile", env=env)
        found["Caddy"] = f"https://localhost:{port}", program

        script = """
            openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.pem -subj /CN=Trial -days 2
            openssl req -newkey rsa:2048 -nodes -keyout key.pem -out asked.pem -subj /CN=localhost
            printf 'subjectAltName=DNS:localhost\\nbasicConstraints=CA:FALSE\\n' > more
            openssl x509 -req -in asked.pem -CA ca.pem -CAkey ca.key -CAcreateserial -out own.pem -days 2 -extfile more
        """
        subprocess.run(["bash", "-ec", script], cwd=folder, check=True, capture_output=True)
        port = free_port()
        text = (ROOT / "deploy/nginx.conf").read_text()
        for old, new in [
            (r"listen 443 ssl;", f"listen 127.0.0.1:{port} ssl;"),
            (r"listen \[::\]:443 ssl;", ""),
            (r"panel\.example\.org;", "localhost;"),
            (r"ssl_certificate .*", f"ssl_certificate {folder}/own.pem;"),
            (r"ssl_certificate_key .*", f"ssl_certificate_key {folder}/key.pem;"),
            (r"127\.0\.0\.1:8080", f"127.0.0.1:{self.port}"),
        ]:
            text = re.sub(old, new, text)
        kinds = ["client_body", "proxy", "fastcgi", "uwsgi", "scgi"]
        own = "\n".join(f"{kind}_temp_path {folder}/{kind};" for kind in kinds)
        text = f"daemon off; pid {folder}/pid; error_log stderr; events {{}}\nhttp {{ {own}\n{text} }}"
        (folder / "nginx.conf").write_text(text)
        nginx = os.environ.get("NGINX") or shutil.which("nginx") or "/usr/sbin/nginx"
        program = Program(nginx, "-c", folder / "nginx.conf", "-p", folder)
        found["nginx"] = f"https://localhost:{port}", program

        self.programs += [program for _, program in found.values()]
        root = folder / "caddy/pki/authorities/local/root.crt"
        for _ in range(100):
            if root.exists():
                break
            time.sleep(0.1)
        (folder / "trusted.pem").write_text(root.read_text() + (folder / "ca.pem").read_text())
        self.set(certificates=folder / "trusted.pem")
        return found

    def again(self):
        """The service is killed and comes back."""
        self.service.process.kill()
        self.service.process.wait()
        self.said += self.service.lines
        self.service = trial.service(self.port, **self.behind)

    def holds(self, *words):
        """Which of these are in the memory of the service."""
        found = set()
        process = pathlib.Path(f"/proc/{self.service.process.pid}")
        with open(process / "mem", "rb", 0) as memory:
            for line in (process / "maps").read_text().splitlines():
                start, end = (int(one, 16) for one in line.split()[0].split("-"))
                if "rw" not in line.split()[1]:
                    continue
                try:
                    memory.seek(start)
                    content = memory.read(end - start)
                except (OSError, ValueError, OverflowError):
                    continue
                found |= {word for word in words if word in content}
        return found

    def browsers(self):
        self.said = []
        self.behind = {"SOULPANEL_TRUSTED_PROXIES": "127.0.0.1", "SOULPANEL_LOG_ADDRESSES": "true"}
        self.again()
        proxies = self.proxies()
        first = self.browser
        kinds = [("Chromium", None), ("Firefox", "firefox"), ("WebKit", "webkit")]
        for number, (kind, name) in enumerate(kinds):
            for proxy, (address, _) in proxies.items():
                self.set(address=address)
                self.expect("soulpanel reload", "read again|loaded|Settings")
                self.browser = self.another(name)
                self.way(f"{kind}, {proxy}", 100 + 10 * number, proxy == "nginx")
        self.browser = first
        said = "\n".join(self.said + self.service.lines + [line for _, one in proxies.values() for line in one.lines])
        self.check("no log holds a value, a code or the secret of a link", not [word for word in self.words if word in said], said[-2000:])

    words = ()

    def way(self, way, price, is_crash):
        """Everything a session goes through, in one browser behind one proxy."""
        browser, server = self.browser, self.server
        begin = time.monotonic()
        link = self.mia.opens()
        browser.order(open=link)
        browser.shows("Type this in the game")
        code = re.search(r"yes (\d{6})", browser.text()).group(1)
        self.mia.say(f"soulpanel yes {code}")
        self.check(f"{way}: the code lets it in", browser.shows("Overview"))
        name = f"Quagga {price}{is_crash:d}"
        browser.change("shop", "settings", price=price, name=name)
        self.check(f"{way}: it saves", browser.saves("shop") and self.file()["price"] == price, self.file())

        # What stands behind the version in the link: room, secret, server.
        secret = link.split("#")[1][1 + 21 : 1 + 43]
        raw = base64.urlsafe_b64decode(link.split("#")[1][1:])
        words = [name, name.encode(), f"yes {code}", secret]
        self.words = [*self.words, name, secret, f"yes {code}"]
        held = self.holds(raw[:16], raw[16:32], *(word if isinstance(word, bytes) else word.encode() for word in words))
        self.check(f"{way}: the service knows the room, and no more", held == {raw[:16]}, held)

        browser.order(see="window.isOld = true, location.reload()")
        browser.order(until="!window.isOld")
        self.check(f"{way}: reloading needs no new code", browser.shows("zoo"))
        # And once more, while the service is gone.
        browser.order(see="window.isOld = true, setTimeout(() => location.reload(), 100), 0")
        self.again()
        browser.order(until="!window.isOld")
        # The proxy had nobody to ask, or the page was not there: people load it once more.
        if "SoulPanel" not in browser.text():
            there = link.split("#")[0]
            browser.order(see=f"location.host.startsWith('localhost') ? location.reload() : (location.href = '{there}')")
        self.check(f"{way}: also while the service restarts", browser.shows("zoo"))
        # A page that was loading when the service went lacks a part, and the browser says so.
        browser.complaints = [one for one in browser.complaints if "module" not in one]
        browser.change("shop", "settings", price=price + 1)
        self.check(f"{way}: goes on after a restart of the service", browser.saves("shop"))

        draft = f"Okapi {price}{is_crash:d}"
        browser.change("shop", "settings", name=draft)
        server.kill() if is_crash else server.stop()
        self.check(f"{way}: the page says that the server is gone", browser.shows("The connection to your server is lost"), browser.text())
        self.check(f"{way}: and shows what is typed", draft in browser.text() or browser.value("shop", "settings", "name") == draft, browser.text())
        self.server.run()
        self.mia = Player(server, "Mia")
        browser.until_gone("The connection to your server is lost")
        browser.go("shop", "settings")
        browser.shows(f"was {name}")
        self.check(f"{way}: which is there without a new link", browser.value("shop", "settings", "name") == draft)
        self.check(f"{way}: and is saved", browser.saves("shop") and self.file()["name"] == draft, self.file())
        self.check(f"{way}: no complaints", not browser.complaints, browser.complaints)
        broken = "new Promise((done) => { addEventListener('securitypolicyviolation', (e) => done(e.effectiveDirective)); fetch('https://127.0.0.1:1/').catch(() => 0); setTimeout(() => done('nothing'), 3000) })"
        refused = browser.order(see=broken)
        self.check(f"{way}: the policy forbids other servers", refused == "connect-src", refused)
        self.mia.say("soulpanel end")
        again = [line for line in browser.lines if line.startswith("typed again")]
        report("   ", *again, f"{way}: {time.monotonic() - begin:.1f} s")

    # ---- strangers

    def strangers(self):
        browser, mia = self.browser, self.mia

        def only(who, *words):
            """It has heard nothing but these news, and no answer."""
            heard = [one for one in who.heard() if "kind" in one]
            return all(one["kind"] == "news" and one["body"]["news"] in words for one in heard), heard

        link = self.opens()
        early = self.stranger(link)
        code = early.code()
        browser.order(open=link)
        browser.shows("Type this in the game")
        own = re.search(r"yes (\d{6})", browser.text()).group(1)
        self.check("two browsers at once see two codes", own != code, (own, code))
        number = early.sends({"ask": "start"})
        self.check("who waits gets no answer", early.answer(number, 2) is None, early.lines)
        mia.say(f"soulpanel yes {own}")
        browser.shows("Overview")
        early.wait_for(lambda line: "closed" in line)
        self.check("the first stranger has heard only the code and the end", *only(early, "code", "end"))
        late = self.stranger(link)
        self.check("the link is worth nothing after its use", late.end() == "used", late.lines)
        self.check("the late one has heard nothing else", *only(late, "end"))
        self.hears("nor does the late one's number count", mia.types(f"soulpanel yes {code}", "."), "[Nn]o|not|nobody")
        other = self.another()
        other.order(open=link)
        self.check("a second browser is told so", other.shows("This link"), other.text())
        self.check("and shows no name of a plugin", "zoo" not in other.text() and "Mia" not in other.text(), other.text())
        browser.change("shop", "settings", price=71)
        self.check("the session goes on all the while", browser.saves("shop"))
        mia.say("soulpanel end")
        browser.shows("type this in the game")
        after = self.stranger(link)
        ended = after.hears(lambda one: "closed" in one or one.get("body", {}).get("news") == "end")
        self.check("nor after the end of the session", bool(ended) and only(after, "end")[0], after.lines)

        link = self.opens()
        three = [self.stranger(link) for _ in range(3)]
        codes = {one.code() for one in three}
        self.check("three can wait", len(codes) == 3 and None not in codes, codes)
        fourth = self.stranger(link)
        self.check("a fourth is sent away", fourth.end() == "full", fourth.lines)
        wrong = [code for code in ("111111", "222222", "333333", "444444", "555555", "666666") if code not in codes]
        for left, code in zip((2, 1), wrong):
            self.hears(f"a wrong code, {left} left", mia.types(f"soulpanel yes {code}", "Attempts left"), f"left: {left}")
        self.hears("the third ends the link", mia.types(f"soulpanel yes {wrong[2]}", "."), "void|ended|new|over")
        ends = {one.end() for one in three}
        self.check("all who wait are sent away", ends == {"refused"}, ends)
        self.hears("and a right one comes too late", mia.types(f"soulpanel yes {codes.pop()}", "."), "[Nn]o|not|nobody")
        self.check("they have heard only code and end", all(only(one, "code", "end")[0] for one in three), [one.lines for one in three])

        self.expect("op Tom", "Tom a server op")
        tom = Player(self.server, "Tom")
        self.programs.append(tom)
        link = self.opens()
        waits = self.stranger(link)
        self.hears("another player cannot type the code", tom.types(f"soulpanel yes {waits.code()}", "."), "[Nn]o|not|nobody")
        self.check("and nobody is in", only(waits, "code")[0], waits.lines)
        waits.say(json.dumps({"raw": "00" * 100}))
        self.check("bytes that nobody has sealed end the connection", waits.wait_for(lambda line: "closed" in line), waits.lines)

        link, heard = self.opens(), []
        for _ in range(25):
            one = Stranger(link)
            self.programs.append(one)
            one.code() if len(heard) % 2 else one.wait_for(lambda line: "{" in line)
            one.process.kill()
            heard.append(only(one, "code", "end")[0])
        self.check("25 one after the other learn nothing", all(heard), heard)
        browser.order(open=link)
        self.check("and the person still gets in", browser.shows("Type this in the game"))
        code = re.search(r"yes (\d{6})", browser.text()).group(1)
        mia.say(f"soulpanel yes {code}")
        self.check("with the right code", browser.shows("Overview"))

    # ---- rights

    def rights(self):
        mia = self.mia
        page = self.stranger()
        price = page.values()["price"]["version"]

        def refuses(what, wanted, answer):
            """Refused as a whole, or for the shop, for one of these reasons."""
            text = json.dumps(answer)
            is_so = answer is not None and not re.search(r'"(saved|in-force)"', text) and re.search(wanted, text)
            self.check(what, is_so, text[:600])

        refuses("a page that does not exist", "not-found", page.asks("page", plugin="shop", page="nothing"))
        refuses("a plugin that does not exist", "not-found", page.asks("page", plugin="nothing", page="settings"))
        refuses("a plugin without pages", "not-found", page.asks("page", plugin="warden", page="settings"))
        refuses("an unknown question", "not-understood|not-found", page.asks("everything"))
        refuses("a question without a name", "not-understood|not-found", page.answer(page.sends({"hello": 1})))
        refuses("a field that does not exist", "does not exist", page.saves(change(1, price, "nothing")))
        refuses("a field of another page", "does not exist", page.saves(change(1, price, "weight")))
        refuses("a save on a page that does not exist", "there is no page", page.saves(change(1, price, page="nothing")))
        refuses("a value that is too large", "from 1 to 1000", page.saves(change(5000, price)))
        refuses("a value of another kind", "not a whole number", page.saves(change("many", price)))
        refuses("a list instead of a value", "not a whole number", page.saves(change([1, 2], price)))
        refuses("another version", "conflict", page.saves(change(11, "999")))
        refuses("no version", "not-understood|conflict", page.saves({"plugin": "shop", "page": "settings", "set": {"price": {"value": 11}}}))
        refuses("settings cannot be removed", "refused|invalid", page.saves({"plugin": "shop", "page": "settings", "remove": price}))
        refuses("an object that does not exist", "does not exist", page.saves(change(1, price, "weight", page="animals", object="nobody")))
        refuses("a save without changes", "limit", page.saves())
        refuses("one bad change spoils the good one", "the field name", page.saves(change(12, price), change("", price, "name")))
        self.check("nothing of it has happened", page.values()["price"]["value"] == 10, page.values()["price"])

        text = json.dumps(page.values())
        self.check("the secret does not come", "sesame" not in text and '"set": true' in text, text)
        refuses("nor by a list", "refused|not-found", page.asks("list", plugin="shop", page="settings", block="all", **{"from": 0, "count": 9}))
        refuses("nor by sorting", "refused|not-found", page.asks("list", plugin="shop", page="animals", block="all", sort=[{"path": "door.password"}], **{"from": 0, "count": 9}))
        extra = page.saves(change(13, price, by="somebody", power=False))
        self.check("an extra field beside a change is not passed over", results(extra) == "not-understood", extra)

        values = page.values()
        once = save(change(14, values["price"]["version"]), id="again-and-again")
        first, second = (page.saves(*once["changes"], id=once["id"]) for _ in range(2))
        self.check("the same save twice happens once", results(first) == {"shop": "saved"} and results(second) in ({"shop": "saved"}, "limit", "not-understood"), (first, second))

        self.power(self.stranger())
        for what, sent in [("a kind of the game server", {"raw": "00" * 40}), ("a second greeting", {"greeting": {"browser": "x"}})]:
            page = self.stranger()
            page.say(json.dumps(sent))
            closed = page.wait_for(lambda line: "closed" in line, 0, 5)
            report(f"    {what}: {closed or page.lines[-1]}")
        page = self.stranger()

        start = [page.sends({"ask": "start"}) for _ in range(300)]
        answers = [page.answer(number, 30) for number in (start[0], start[-1])]
        self.check("300 questions at once do not harm", answers[0] and answers[1] or page.hears(lambda one: "closed" in one, 1), answers)
        self.server.expect("the server goes on", "soulpanel status", "Plugins with pages")

        self.forbids(refuses)

    def power(self, page):
        """A change of what gives power over the server."""
        mia, command = self.mia, lambda: page.values()["command"]["version"]

        def waits(what, answer, *changes):
            start = len(mia.lines)
            number = page.sends(save(*changes))
            asked = mia.hears("gives power over the server", start, 5)
            self.check(f"{what}: the game asks", asked, mia.lines[start:])
            shown = mia.hears("op Eve", start, 5)
            self.check(f"{what}: and shows it", shown, mia.lines[start:])
            self.check(f"{what}: nothing has happened before", "op Eve" not in str(self.file()["command"]), self.file())
            mia.say(answer)
            return results(page.answer(number))

        values = page.values()
        harmless = [change(15, values["price"]["version"])]
        is_refused = waits("power", "soulpanel refuse", change("op Eve", command(), "command"))
        self.check("a no counts", is_refused == "not-agreed", is_refused)
        is_refused = waits("power beside something harmless", "soulpanel refuse", *harmless, change("op Eve", command(), "command"))
        self.check("a no counts for both", is_refused == "not-agreed" and self.file()["price"] != 15, (is_refused, self.file()))
        start = len(mia.lines)
        answer = page.saves(change("say " + "x" * 150 + " op Eve", command(), "command"))
        seen = mia.hears("op Eve", start, 2)
        self.check("the end of a long one cannot be hidden", seen or "refused" in json.dumps(answer), (answer, mia.lines[start:]))
        if seen:
            mia.say("soulpanel refuse")
        start = len(mia.lines)
        number = page.sends(save(change("op Eve", command(), "command")) | {"allowed": True, "answer": "yes"})
        self.check("a yes in the message does not count", page.answer(number, 3) is None and mia.hears("gives power", start), page.lines[-3:])
        mia.leave()
        ended = page.answer(number)
        self.check("who leaves has not agreed", "You left the game" in json.dumps(ended), ended)
        self.check("nothing on the disk", self.file()["command"] != "op Eve", self.file())
        self.mia = Player(self.server, "Mia")

    def forbids(self, refuses):
        """A permission plugin says no, while somebody is in."""

        def warden(word, node):
            self.expect(f"warden {word} {node}", f"warden: {word} {node}")

        for node, what in [
            ("soulpanel.edit.shop.settings.price", "one value"),
            ("soulpanel.edit.shop.settings", "all values of a page"),
            ("soulpanel.edit.shop", "all values of a plugin"),
        ]:
            for word in ("deny", "quietly-deny"):
                # What was denied once stays so for the session, so each needs its own.
                page = self.stranger()
                version = page.values()["price"]["version"]
                warden(word, node)
                refuses(f"{what} ({word})", "forbidden|may not|right|allowed", page.saves(change(16, version)))
                warden("allow", node)
                warden("forget", node)
        self.check("nothing of it on the disk", self.file()["price"] != 16, self.file())
        for node, what in [("soulpanel.see.shop.settings", "a page"), ("soulpanel.see.shop", "a plugin")]:
            page = self.stranger()
            warden("deny", node)
            refuses(f"{what} is not shown", "not-found|forbidden", page.asks("page", plugin="shop", page="settings"))
            warden("forget", node)
        page = self.stranger()
        version = page.values()["command"]["version"]
        start = len(self.mia.lines)
        warden("deny", "soulpanel.power")
        answer = page.saves(change("op Eve", version, "command"))
        self.check("power without the right to it", results(answer) == {"shop": "refused"} and not self.mia.hears("gives power", start, 1), answer)
        warden("forget", "soulpanel.power")

        page = self.stranger()
        start = len(self.mia.lines)
        number = page.sends(save(change("op Eve", version, "command")))
        self.mia.hears("gives power", start)
        warden("deny", "soulpanel.edit.shop.settings.command")
        self.mia.say("soulpanel allow")
        answer = page.answer(number)
        self.check("the right goes while the game asks", "You may not change this" in json.dumps(answer), answer)
        warden("forget", "soulpanel.edit.shop.settings.command")
        self.check("nothing on the disk", self.file()["command"] != "op Eve", self.file())
        for word in ("deny", "quietly-deny"):
            page = self.stranger()
            warden(word, "soulpanel.use")
            # Without the news it is noticed with the next question.
            page.sends({"ask": "start"})
            self.check(f"without the right to the panel the session ends ({word})", page.end() == "game", page.lines[-3:])
            self.hears("and no new one begins", self.mia.types("soulpanel", "."), "Unknown|permission|not")
            warden("allow", "soulpanel.use")
            warden("forget", "soulpanel.use")
        scoped = self.mia.opens("soulpanel shop settings")
        page = Stranger(scoped)
        self.programs.append(page)
        self.mia.say(f"soulpanel yes {page.code()}")
        page.hears(lambda one: one.get("body", {}).get("news") == "open")
        refuses("a session for one page: another page", "not-found|forbidden", page.asks("page", plugin="shop", page="animals"))
        refuses("another plugin", "not-found|forbidden", page.asks("page", plugin="zoo", page="settings"))
        refuses("a save elsewhere", "not-found|forbidden|refused", page.saves(change(17, "1", plugin="zoo")))
        self.check("nothing there on the disk", self.file("zoo")["price"] != 17, self.file("zoo"))

    # ---- disk

    def fault(self, text=""):
        self.file_of_faults.write_text(text)

    def disk(self):
        browser = self.browser
        self.enter()

        def is_told(*texts):
            browser.shows(texts[0])
            text = browser.text()
            return all(one in text for one in texts), text

        self.fault("full 0 plugins/shop/")
        for plugin in ("shop", "zoo"):
            browser.change(plugin, "settings", price=31)
        browser.save()
        self.check("a full disk for one of two plugins", *is_told("not on the disk yet", "No space left", "Saved zoo"))
        self.check("it is true", (self.file()["price"], self.file("zoo")["price"]) == (10, 31), self.file())
        self.check("the save stays open", '"shop"' in (self.is_open() or ""), self.is_open())
        self.fault()
        self.check("it is saved once there is space", browser.shows("Saved") and self.reaches("price", 31), browser.text())
        self.check("and closed", self.closes(20), self.is_open())

        self.fault("full 40 plugins/shop/")
        browser.change("shop", "settings", price=32)
        browser.save()
        self.check("half of the file fits", *is_told("being written"))
        self.server.kill()
        self.fault()
        self.comes_back()
        self.check("killed meanwhile: the old value", self.file()["price"] == 31, self.file())
        self.server.expect("and the log says so", "soulpanel log shop", "was not changed.*price = 32")
        self.enter(again=True)
        self.check("the page has kept what was typed, beside what counts", browser.value("shop", "settings", "price") == "32" and browser.shows("was 31"), browser.text())

        for space in (0, 100):
            self.fault(f"full {space} plugins/soulpanel/")
            browser.change("shop", "settings", price=33)
            browser.save()
            told = browser.shows("not saved")
            self.check(f"no place for the log ({space} bytes): nothing is changed", told and self.file()["price"] == 31, browser.text())
            report("    the page says:", re.findall(r".*(?:log|disk|space).*", browser.text())[:3])
            self.fault()
        self.check("and it is once there is", browser.saves("shop") and self.file()["price"] == 33, self.file())
        bad = [line for file in (self.plugins / "soulpanel/log").iterdir() for line in file.read_text().splitlines() if not line.endswith("}")]
        self.check("no line of the log is torn", not bad, bad)

        file = self.plugins / "shop/shop.cbor"
        file.write_bytes(file.read_bytes().replace(b"Corner shop", b"Korner shop"))
        browser.change("shop", "settings", price=34)
        browser.save()
        self.check("a file changed by hand", *is_told("not on the disk yet", "changed by hand"))
        self.check("is not written over", self.file()["name"] == "Korner shop" and self.file()["price"] == 33, self.file())
        self.expect("soulshale plugins disable shop", "disabled")
        self.expect("soulshale plugins enable shop", "enabled")
        self.check("the save that is lost is closed", self.closes(20), self.is_open())
        self.server.expect("the log says that it is lost", "soulpanel log shop", "never came to the disk.*price = 34")
        self.check("the file counts", browser.becomes("shop", "settings", "name", value="Korner shop"), browser.text())
        report("    the page says:", browser.text()[-400:])

        self.at_once()
        self.goes_meanwhile()
        self.objects()

    def reaches(self, path, value, plugin="shop", seconds=10):
        for _ in range(seconds * 10):
            if self.file(plugin).get(path) == value:
                return True
            time.sleep(0.1)
        return False

    def closes(self, seconds=10):
        for _ in range(seconds * 10):
            if not self.is_open():
                return True
            time.sleep(0.1)
        return False

    def at_once(self):
        """Saves that want the same value at the same moment."""
        page = self.stranger()
        bad = []
        for turn in range(20):
            time.sleep(0.25)
            version = page.values()["price"]["version"]
            numbers = [page.sends(save(change(100 + turn * 2 + one, version))) for one in (0, 1)]
            ends = [results(page.answer(number)) for number in numbers]
            values = [one.get("shop") if isinstance(one, dict) else one for one in ends]
            won = 100 + turn * 2 + (values.index("saved") if "saved" in values else 9)
            if values.count("saved") != 1 or not {"conflict", "busy"} & set(values) or self.file()["price"] != won:
                bad.append((values, won, self.file()["price"]))
        self.check("20 times two saves at once: one is saved, one is told", not bad, bad)
        bad, faster = [], 0
        for turn in range(20):
            time.sleep(0.25)
            version = page.values()["price"]["version"]
            number = page.sends(save(change(200 + turn, version)))
            time.sleep(turn / 2000)
            self.expect(f"shop price {300 + turn}", "price is set")
            result = results(page.answer(number))
            faster += result == {"shop": "conflict"}
            # The command is last in any case: either it came first, or it has changed what was saved.
            if result not in ({"shop": "saved"}, {"shop": "conflict"}) or not self.reaches("price", 300 + turn):
                bad.append((result, self.file()["price"]))
        self.check(f"20 times a command meanwhile, {faster} times first: no value is lost", not bad, bad)

    def goes_meanwhile(self):
        """A plugin goes while it writes."""
        for goes, says in (("shop", 501), ("soulpanel", 503)):
            page = self.stranger()
            self.expect("shop writing-seconds 3", "is set")
            self.reaches("writing-seconds", 3)
            number = page.sends(save(change(says, page.values()["price"]["version"])))
            page.hears(lambda one: one.get("body", {}).get("step") == "in-force")
            self.expect(f"soulshale plugins disable {goes}", "disabled")
            answer = page.answer(number, 5)
            self.expect(f"soulshale plugins enable {goes}", "enabled")
            report(f"    {goes} goes during a save, the page hears:", json.dumps(answer), page.told()[-1:])
            self.check(f"{goes} goes meanwhile: the save is closed", self.closes(), self.is_open())
            time.sleep(0.5)
            last = [line for line in self.journal() if f'{says}' in json.dumps(line) and "result" in line]
            is_there = self.reaches("price", says, seconds=4)
            word = last[-1]["result"] if last else None
            self.check(f"{goes} goes meanwhile: the log knows how it ended", word == ("saved" if is_there else "refused"), (is_there, last))
            self.expect("shop writing-seconds 0", "is set")
            self.reaches("writing-seconds", 0, seconds=6)

    def objects(self):
        page = self.stranger()
        place = {"plugin": "shop", "page": "animals"}
        kind = {"kind": "ape", "weight": 40}
        made = page.saves(place | {"object": "tim", "make": kind})
        self.check("a new object", results(made) == {"shop": "saved"} and "tim" in self.file()["animals"], (made, self.file()))
        for what, wrong, reason in [
            ("a name that is taken", {"object": "tim", "make": kind}, "exists|taken"),
            ("an object without a value it needs", {"object": "tom", "make": {"kind": "ape"}}, "invalid|missing"),
            ("an object with a field it has not", {"object": "tom", "make": kind | {"wings": 2}}, "not-found|no longer|exist"),
            ("a removal with another version", {"object": "tim", "remove": "1"}, "conflict"),
        ]:
            answer = page.saves(place | wrong)
            self.check(what, results(answer) != {"shop": "saved"} and re.search(reason, json.dumps(answer)), answer)
        self.check("as before", self.file()["animals"] == ["leo", "max", "tim", "zoe"], self.file())
        self.enter()
        browser = self.browser
        browser.go("shop", "animals", "tim")
        self.fault("full 0 plugins/shop/")
        browser.press("Delete")
        browser.shows("Cancel")
        browser.press("Delete")
        browser.shows("not on the disk yet")
        self.check("a removal on a full disk is not called done", "tim" in self.file()["animals"], browser.text())
        self.fault()
        self.check("and is, once there is space", self.closes() and "tim" not in self.file()["animals"], self.file())

    # ---- kills

    def kills(self):
        """Killed at every access to the disk of two saves in a row, then at random moments."""
        said = {}
        random.seed(1)
        begin, _, last = PART.partition("-") if PART else ("1", "-", "")
        point, tried = int(begin) - 1, 0
        # The random moments belong to the part with the end.
        moments = [] if last else [round(random.uniform(0, 0.12), 3) for _ in range(10)]
        while point is not None or moments:
            moment = moments.pop() if point is None else None
            point = point + 1 if point is not None else None
            if point and last and point > int(last):
                break
            page = self.stranger()
            lines = len(self.journal())
            before = {plugin: self.file(plugin)["price"] for plugin in ("shop", "zoo")}
            values = {plugin: page.values(plugin)["price"] for plugin in before}
            first, second = 100 + tried * 2 % 800, 101 + tried * 2 % 800
            start = len(self.server.lines)
            self.fault(f"kill {point} plugins/" if point else "")
            both = [change(first, value["version"], plugin=plugin) for plugin, value in values.items()]
            numbers = [page.sends(save(*both))]
            if moment is not None:
                time.sleep(moment)
                self.server.process.kill()
            heard = [self.hears_or_dies(page, numbers[0])]
            if heard[0] and moment is None and results(heard[0]) == {"shop": "saved", "zoo": "saved"}:
                values = {plugin: page.values(plugin)["price"] for plugin in before}
                both = [change(second, value["version"], plugin=plugin) for plugin, value in values.items()]
                numbers.append(page.sends(save(*both)))
                heard.append(self.hears_or_dies(page, numbers[1]))
            time.sleep(0.2)
            if moment is None and self.server.process.poll() is None:
                self.fault()
                self.check(f"both saves have {point - 1} points", point > 50, point)
                point = None
                continue
            tried += 1
            where = next((line for line in self.server.lines[start:] if line.startswith("fault: ")), f"after {moment} s")
            self.fault()
            page.process.kill()
            self.comes_back()
            self.closes()
            wrong = self.judged(self.journal()[lines:], before, heard, (first, second))
            said[where.split("plugins/")[-1]] = said.get(where.split("plugins/")[-1], 0) + 1
            self.check(f"{tried}. {where.replace(str(self.server.folder), '')}", not wrong, wrong)
        report("    killed at", tried, "points:", said)

    def hears_or_dies(self, page, number):
        """The answer, or none if the server is killed before."""
        answer = None
        for _ in range(100):
            is_dead = self.server.process.poll() is not None
            if (answer := page.answer(number, 0.2)) or is_dead:
                break
        return answer

    def judged(self, lines, before, heard, wanted):
        """What is wrong after a kill: the log, the disk, and what the browser had heard."""
        wrong = []
        ends = {line["order"]: line for line in lines if "order" in line and "result" in line}
        for line in lines:
            if line.get("what") == "wanted" and line["order"] not in ends:
                wrong.append(f"no end of {line}")
        now = {plugin: self.file(plugin)["price"] for plugin in before}
        for plugin, value in now.items():
            # What the disk has to hold after each save whose end the log knows.
            held = before[plugin]
            for price in wanted:
                asked = [l for l in lines if l.get("what") == "wanted" and l["plugin"] == plugin and f'"price": {price}}}' in json.dumps(l)]
                result = ends[asked[-1]["order"]]["result"] if asked and asked[-1]["order"] in ends else None
                if result == "saved":
                    held = price
                elif result not in ("refused", None):
                    wrong.append(f"{plugin}: {price} ends as {result}")
            if value != held:
                wrong.append(f"{plugin}: the log says {held}, the disk {value}")
        for price, answer in zip(wanted, heard):
            for plugin, result in (results(answer) or {}).items() if isinstance(results(answer), dict) else []:
                if result == "saved" and now[plugin] < price:
                    wrong.append(f"{plugin}: the browser heard that {price} is saved, the disk has {now[plugin]}")
        if self.is_open():
            wrong.append(f"still open: {self.is_open()}")
        return wrong


def prepare():
    trial.prepare()
    if not os.environ.get("SKIP_BUILD"):
        build("scripts/warden", "native")
    WORK.mkdir(parents=True, exist_ok=True)
    source = ROOT / "scripts/fault.c"
    # Put in its place whole: another part may be using it.
    made = WORK / f"fault{PART}.new"
    subprocess.run(["cc", "-shared", "-fPIC", "-o", made, source, "-ldl"], check=True)
    made.replace(WORK / "fault.so")


def main(names):
    parts = ["browsers", "strangers", "rights", "disk", "kills"]
    if set(names) - set(parts):
        sys.exit(__doc__)
    prepare()
    failed = []
    for name in names or parts:
        print(f"---- {name}", flush=True)
        # A file of its own, so that both can run side by side.
        file = WORK / f"fault-{name}{PART}.txt"
        file.write_text("")
        fault = {"FAULT": str(file), "LD_PRELOAD": str(WORK / "fault.so")} if name in ("disk", "kills") else {}
        safety = Safety(name, *[DIST / "warden.soul"] * (name == "rights"), **fault)
        try:
            safety.run(getattr(safety, name))
        except SystemExit as error:
            failed.append(f"{name}: {error}")
    sys.exit("\n".join(failed) or 0)


if __name__ == "__main__":
    main(sys.argv[1:])
