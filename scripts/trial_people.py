#!/usr/bin/env python3
"""Several people with different rights at the same time, on a real server with a permission plugin.

usage: trial_people.py [roles | two | loses | whitelist | absent | guests | later | asked | buttons | files | several | website | restart] ...     all of them without a name

- roles       a role, its limits, and `/soulpanel test`; a wrong roles.toml
- two         two people at once, the list of sessions, and one ends that of the other
- loses       a right goes, or comes, while a page is open
- whitelist   who is out of the game and could not come back
- absent      a permission plugin that cannot tell, allows or denies while somebody is out of the game
- guests      somebody without an account of the game, whoever has invited them, and how that ends
- later       proposals, a question to somebody else, taking a change back, and the log
- asked       what the question shows of letters nobody sees, and the console as the one who agrees
- buttons     what a button does, work that goes on for longer, and who may do and see that
- files       a list into a plugin and out of it, a lost connection, hostile files, and all settings as
              a text into another plugin
- website     buttons, a question about several objects, and proposals, all of it in two browsers
- restart     both go on after a restart, and a role that is another one meanwhile does not

Builds everything first; SKIP_BUILD=1 uses what is there. PROFILE=trial builds the packages faster.
By starting the server you accept Minecraft's EULA (https://aka.ms/MinecraftEULA).
"""

import base64
import hashlib
import json
import re
import sys
import time

import trial
from bundle import DIST
from safety import Safety, Stranger, change, results, save
from server import build
from trial import Player

ROLES = """
[roles.shop]
rights = ["see.shop", "edit.shop"]

[roles.carer]
rights = ["see.zoo.animals", "edit.zoo.animals", "remove.zoo.animals"]
only = { "zoo.animals" = ["l*"] }
"""


class People(Safety):
    def __init__(self):
        super().__init__("people", DIST / "warden.soul")
        self.file_of_roles = self.plugins / "soulpanel/roles.toml"
        self.file_of_roles.write_text(ROLES)
        # A language that whoever runs the server has added.
        added = self.plugins / "soulpanel/lang/de.json"
        added.parent.mkdir(exist_ok=True)
        added.write_text(json.dumps({"soulpanel.away.you": "Du bist nicht im Spiel."}))
        self.expect("soulpanel reload", "read again|loaded|Settings")
        self.tom = self.joins("Tom")
        for node in ("use", "role.shop", "role.carer"):
            self.warden("allow", f"Tom soulpanel.{node}")
        self.other = self.another()

    def joins(self, name):
        player = Player(self.server, name)
        self.programs.append(player)
        return player

    def warden(self, word, node):
        self.expect(f"warden {word} {node}", f"warden: {word} {node}")

    def lets_in(self, player, browser, command="soulpanel"):
        """Opens the page of somebody in this browser."""
        browser.order(open=player.opens(command))
        browser.shows("Type this in the game")
        code = re.search(r"yes (\d{6})", browser.text()).group(1)
        player.say(f"soulpanel yes {code}")
        browser.shows("Overview")

    def ends(self):
        self.server.expect("all sessions end", "soulpanel end all", "Sessions ended|no session")

    def roles(self):
        server, tom, other = self.server, self.tom, self.other
        server.expect("the roles", "soulpanel roles", "carer · see.zoo.animals")
        server.expect("one of them", "soulpanel roles carer", "on zoo.animals only: l")
        for right, pattern in [
            ("edit.shop.settings.price", "The role shop allows it by edit.shop"),
            ("edit.zoo.animals.weight", "The role carer allows it .* for l. only"),
            ("power.shop.settings.command", "Nobody allows it. Roles they have: carer, shop"),
        ]:
            server.expect(f"who decides about {right}", f"soulpanel test Tom {right}", pattern)
        server.expect("an operator", "soulpanel test Mia power.shop", "Mia may: soulpanel.power.shop")
        self.lets_in(tom, other)
        self.check("the page names the role", other.shows("Tom · carer, shop"))
        other.change("shop", "settings", price=33)
        self.check("what the role allows is saved", other.saves("shop") and self.file()["price"] == 33, self.file())
        other.go("zoo", "animals")
        self.check("the limited table", other.shows("leo") and "max" not in other.text() and "zoe" not in other.text(), other.text())
        other.go("zoo", "settings")
        self.check("a page that is hidden", other.shows("does not exist, or you may not see it"), other.text())
        self.file_of_roles.write_text("[roles.shop]\nrights = [\n  'fly.shop']\n")
        server.expect("a mistake is named with its line", "soulpanel reload", r"roles.toml.*3.*does not begin")
        other.go("shop", "settings")
        self.check("and the roles from before count", other.value("shop", "settings", "price") == "33", other.text())
        self.file_of_roles.write_text(ROLES)
        self.expect("soulpanel reload", "read again|loaded|Settings")

    def two(self):
        browser, other, mia, tom = self.browser, self.other, self.mia, self.tom
        self.ends()
        self.lets_in(mia, browser)
        self.lets_in(tom, other)
        browser.go("shop", "settings")
        other.change("shop", "settings", price=44)
        self.check("one saves", other.saves("shop"))
        self.check("the other sees it", browser.order(until="[...document.querySelectorAll('input')].some((i) => i.value === '44')"))
        browser.change("shop", "settings", price=45)
        other.change("shop", "settings", price=46)
        self.check("both change the same: the first counts", browser.saves("shop"))
        other.save()
        self.check("and the other decides", other.shows("needs your decision") or other.shows("conflict"), other.text())
        other.press("Discard")
        self.hears("everybody sees their own session", tom.types("soulpanel sessions", "Tom"), "Tom")
        self.hears("and operators all", mia.types("soulpanel sessions", "Tom"), "Tom")
        self.hears("nobody ends that of others", tom.types("soulpanel end Mia", "."), "no session")
        self.hears("except with the right for it", mia.types("soulpanel end Tom", "ended"), "ended: 1")
        self.check("it is over there", other.shows("type this in the game"), other.text())
        browser.change("shop", "settings", price=47)
        self.check("and goes on here", browser.saves("shop"))
        # A code belongs to one of two links, whichever that is.
        links = [tom.opens(), mia.opens()]
        first, second = (self.stranger(link) for link in links)
        code, _ = first.code(), second.code()
        self.hears("a code of somebody else", mia.types(f"soulpanel yes {code}", "Attempts left"), "left: 2")
        tom.say(f"soulpanel yes {code}")
        self.check("their own", first.hears(lambda one: one.get("body", {}).get("news") == "open"), first.lines)
        self.check("nobody else is in", second.answer(second.sends({"ask": "start"}), 1) is None, second.lines)

    def loses(self):
        tom, other = self.tom, self.other
        self.ends()
        self.lets_in(tom, other)
        other.change("shop", "settings", price=50)
        self.warden("deny", "Tom soulpanel.edit.shop.settings.price")
        self.check("the field is closed at once", other.shows("One cannot be saved"), other.text())
        before = self.file()["price"]
        page = self.stranger(tom.opens())
        tom.say(f"soulpanel yes {page.code()}")
        page.hears(lambda one: one.get("body", {}).get("news") == "open")
        values = page.values()
        answer = page.saves(change(51, values["price"]["version"]))
        self.check("a page that sends it all the same", "saved" not in str(answer) and self.file()["price"] == before, answer)
        self.warden("allow", "Tom soulpanel.power.shop")
        self.warden("allow", "Tom soulpanel.see.zoo.settings")
        answer = page.saves(change("say hi", values["command"]["version"], "command"))
        self.check("a new right does not count in an open session", "saved" not in str(answer), answer)
        answer = page.asks("page", plugin="zoo", page="settings")
        self.check("nor for a page", answer.get("refused") == "not-found", answer)
        self.hears("two sessions are the most", tom.types("soulpanel", "sessions already"), "You have 2")
        tom.types("soulpanel end", "ended")
        page = self.stranger(tom.opens())
        tom.say(f"soulpanel yes {page.code()}")
        page.hears(lambda one: one.get("body", {}).get("news") == "open")
        self.check("it does with the next link", "values" in page.asks("page", plugin="zoo", page="settings"))
        self.warden("deny", "Tom soulpanel.use")
        self.check("without the last right the session ends", page.end() == "game", page.lines[-2:])
        self.warden("allow", "Tom soulpanel.use")
        for node in ("edit.shop.settings.price", "power.shop", "see.zoo.settings"):
            self.warden("forget", f"Tom soulpanel.{node}")

    def stays(self, what, page):
        """The server is asked every five seconds."""
        gone = page.hears(lambda one: one.get("body", {}).get("news") == "end", 8)
        self.check(what, not gone and "values" in page.asks("page", plugin="shop", page="settings"), page.lines[-2:])

    def goes(self, player):
        start = len(self.server.lines)
        player.leave()
        self.server.wait_for(f"{player.name} lost connection", 10, start)

    def whitelist(self):
        self.ends()
        his, hers = self.sits_down(self.tom), self.sits_down(self.mia)
        self.expect("whitelist add Tom", "Tom")
        self.expect("whitelist on", "[Ww]hitelist")
        self.goes(self.mia)
        self.expect("whitelist remove Tom", "Tom")
        self.stays("who is in the game keeps the session without the whitelist", his)
        self.stays("and so does an operator who is out of the game", hers)
        self.expect("whitelist add Tom", "Tom")
        self.goes(self.tom)
        self.stays("somebody on the whitelist keeps it, too", his)
        self.expect("whitelist remove Tom", "Tom")
        self.check("taken off the whitelist it ends by itself", his.end() == "game", his.lines[-2:])
        self.expect("whitelist off", "[Ww]hitelist")
        self.tom = self.joins("Tom")
        his = self.sits_down(self.tom)
        self.goes(self.tom)
        self.stays("without a whitelist everybody keeps it", his)
        self.expect("whitelist on", "[Ww]hitelist")
        self.check("it ends when the whitelist is switched on", his.end() == "game", his.lines[-2:])
        self.stays("but not that of the operator", hers)
        self.expect("whitelist off", "[Ww]hitelist")
        self.mia, self.tom = self.joins("Mia"), self.joins("Tom")

    def absent(self):
        self.ends()
        his, guests = self.sits_down(self.tom), self.guest_in(self.invites("soulpanel invite Lena shop 1d"))
        price = self.file()["price"]
        version = his.values()["price"]["version"]
        self.goes(self.tom)
        self.goes(self.mia)
        for word, what in (("unknown", "it cannot tell"), ("forget", "it allows")):
            for name in ("Tom", "Mia"):
                self.warden(word, f"{name} *")
            answer = his.saves(change(price + 1, version))
            self.check(f"nothing is changed, {what}", results(answer) == "offline" and "You are not in the game" in answer["text"], answer)
            answer = guests.saves(change(price + 1, version))
            self.check("nor by a guest", results(answer) == "offline" and "Mia, who has invited you" in answer["text"], answer)
            self.check("the page stays", all("missing" not in str(page.asks("page", plugin="shop", page="settings")["description"]["blocks"][0]) for page in (his, guests)))
        his.asks("language", language="de")
        answer = his.saves(change(price + 1, version))
        self.check("in German", "Du bist nicht im Spiel" in answer["text"], answer)
        node = "soulpanel.edit.shop.settings.price"
        for name, page in (("Tom", his), ("Mia", guests)):
            self.warden("deny", f"{name} {node}")
            answer = page.saves(change(price + 1, version))
            self.check(f"what {name} is denied is said to be that", results(answer) == {"shop": "refused"} and node in str(answer), answer)
            self.check("and is closed on the page", node in str(page.asks("page", plugin="shop", page="settings")["description"]))
            answer = page.saves(change("Fair", page.values()["name"]["version"], "name"))
            self.check("the rest is as before", results(answer) == "offline", answer)
        self.check("nothing was changed", self.file()["price"] == price, self.file())
        self.warden("deny", "Tom soulpanel.use")
        self.check("without the last right the session ends", his.end() == "game", his.lines[-2:])
        self.warden("allow", "Tom soulpanel.use")
        for name in ("Tom", "Mia"):
            self.warden("forget", f"{name} {node}")
        self.expect("soulpanel guest remove Lena", "Lena")
        self.mia, self.tom = self.joins("Mia"), self.joins("Tom")

    def asked(self):
        """In the game, and with `confirm.power = "console"`."""
        mia, server = self.mia, self.server
        self.ends()
        page = self.sits_down(mia)
        before = self.file()["command"]
        typed = "say hi\n/op Tom\u200b"
        version = page.values()["command"]["version"]
        start = len(mia.lines)
        waiting = page.sends(save(change(typed, version, "command")))
        shown = mia.hears("say hi", start) or ""
        self.check("the question shows what nobody would see", "say hi\\n/op Tom\\u{200b}" in shown, mia.lines[start:])
        mia.say("soulpanel refuse")
        answer = page.answer(waiting)
        self.check("and a no is a no", "saved" not in str(results(answer)) and self.file()["command"] == before, answer)

        self.settings.write_text(self.settings.read_text().replace('power = "self"', 'power = "console"'))
        self.expect("soulpanel reload", "read again|loaded|Settings")
        for word, kept in ("refuse", before), ("allow", "say three"):
            version = page.values()["command"]["version"]
            start, told = len(server.lines), len(mia.lines)
            waiting = page.sends(save(change("say three", version, "command")))
            self.check(f"the console is asked, {word}", server.wait_for("somebody else has to agree", 10, start), None)
            server.wait_for("say three", 10, start)
            mia.types(f"soulpanel {word}", ".")
            self.check("Mia cannot answer that herself", page.answer(waiting, 1) is None and self.file()["command"] == before, mia.lines[told:])
            server.say(f"soulpanel {word}")
            answer = page.answer(waiting)
            is_saved = results(answer) == {"shop": "saved"}
            self.check(f"the console decides, {word}", is_saved == (word == "allow") and self.file()["command"] == kept, answer)
        self.settings.write_text(self.settings.read_text().replace('power = "console"', 'power = "self"'))
        self.expect("soulpanel reload", "read again|loaded|Settings")

    def invites(self, command):
        """Types a command that makes a link for somebody else. The link."""
        start = self.mia.say(command)
        found = self.mia.wait_for(lambda line: re.search(r'https?://localhost[^"\\\\ ]*#[^"\\\\ ]+', line), start)
        return found.group() if found else sys.exit(f"no link: {self.mia.lines[start:]}")

    def guest_in(self, link):
        page = self.stranger(link)
        self.mia.say(f"soulpanel yes {page.code()}")
        self.check("the inviter types the code", page.hears(lambda one: one.get("body", {}).get("news") == "open"), page.lines)
        return page

    def guests(self):
        mia, tom = self.mia, self.tom
        self.ends()
        tom.say("soulpanel invite Eva shop")
        self.server.wait_for("Tom issued server command: /soulpanel invite", 10)
        self.server.expect("nobody invites without the right", "soulpanel guests", "Nobody is invited")
        self.warden("allow", "Tom soulpanel.invite")
        self.hears("nor with a role one has not oneself", tom.types("soulpanel invite Eva look", "You cannot give"), "see.zoo")
        self.hears("nor for too long", mia.types("soulpanel invite Lena shop 30d", "at most"), "7 days")
        link = self.invites("soulpanel invite Lena shop 3d")
        self.hears("the list", mia.types("soulpanel guests", "Lena"), "shop · by Mia · their link waits · for 3 days")
        page = self.guest_in(link)
        start = page.asks("start")
        self.check("she is a guest here", (start["person"], start["role"], start["may"]) == ("Lena", "shop", []), start)
        self.check("and sees the pages of the role", [one["id"] for one in start["plugins"]] == ["shop"], start["plugins"])
        self.check("nothing about others", page.asks("sessions").get("refused") == "not-found")
        price = page.values()["price"]
        answer = page.saves(change(71, price["version"]))
        self.check("she saves", results(answer) == {"shop": "saved"} and self.file()["price"] == 71, answer)
        self.hears("the game says so to the inviter", mia.hears("saved from the browser") or "", "[Pp]rice")
        answer = page.saves(change("op Lena", page.values()["command"]["version"], "command"))
        self.check("not what the role leaves out", "saved" not in str(answer), answer)
        self.warden("deny", "Mia soulpanel.edit.shop.settings.price")
        answer = page.saves(change(72, page.values()["price"]["version"]))
        self.check("never more than the inviter has now", "saved" not in str(answer) and self.file()["price"] == 71, answer)
        self.warden("forget", "Mia soulpanel.edit.shop.settings.price")
        mia.leave()
        self.server.wait_for("Mia lost connection", 10)
        # The line comes a moment before the server has let go of her, and until then she counts.
        self.server.expect("the inviter is out of the game", "list", r"players online(?!.*Mia)")
        answer = page.saves(change("Fair", page.values()["name"]["version"], "name"))
        self.check("nothing while the inviter is away", answer.get("refused") == "offline" and "Mia" in answer["text"], answer)
        self.mia = mia = self.joins("Mia")
        self.hears("the inviter sees her session", mia.types("soulpanel sessions", "Lena"), "A browser on another system")
        self.hears("only the inviter opens it again", tom.types("soulpanel guest open Lena", "."), "no guest Lena")
        link = self.invites("soulpanel guest open Lena")
        self.check("a new link ends the old session", page.end() == "game", page.lines[-2:])
        page = self.guest_in(link)
        self.warden("deny", "Mia soulpanel.invite")
        self.check("without the right to invite she is out", page.end() == "game", page.lines[-2:])
        self.warden("forget", "Mia soulpanel.invite")
        page = self.guest_in(self.invites("soulpanel guest open Lena"))
        self.hears("removed", mia.types("soulpanel guest remove Lena", "invited any"), "Lena is not invited any more")
        self.check("she is out", page.end() == "game", page.lines[-2:])
        self.warden("forget", "Tom soulpanel.invite")
        # The browser is a guest of the console and stays so over a restart.
        start = self.server.say("soulpanel invite Max look 2h")
        found = self.server.wait_for(r"localhost\S*#", 10, start)
        self.browser.order(open=re.search(r"http\S+", found).group())
        self.browser.shows("Type this in the game")
        code = re.search(r"yes (\d{6})", self.browser.text()).group(1)
        self.server.expect("a guest of the console", f"soulpanel yes {code}", "Max is in|is in")
        self.check("sees all pages", self.browser.shows("2 plugins of"), self.browser.text())

    def sits_down(self, player, can="proposals-1"):
        """A page of this player that keeps to no rule."""
        page = Stranger(player.opens(), can)
        self.programs.append(page)
        player.say(f"soulpanel yes {page.code()}")
        self.check("somebody is let in", page.hears(lambda one: one.get("body", {}).get("news") == "open"), page.lines)
        return page

    def later(self):
        mia, tom, server = self.mia, self.tom, self.server
        self.ends()
        self.warden("allow", "Tom soulpanel.use")
        self.warden("allow", "Tom soulpanel.see.shop")
        self.warden("forget", "Tom soulpanel.role.shop")
        self.warden("allow", "Tom soulpanel.propose.shop")
        his, hers = self.sits_down(tom), self.sits_down(mia)
        does = lambda page, ask, **more: page.answer(page.sends(save() | {"ask": ask} | more))
        values = his.values()
        before = self.file()
        wanted = [change(81, values["price"]["version"]), change("say cheap", values["command"]["version"], "command")]
        answer = his.saves(*wanted)
        self.check("a proposal is no save", "saved" not in str(answer) and self.file() == before, answer)
        start = len(mia.lines)
        answer = does(his, "propose", changes=wanted, why="for the sale")
        number = answer.get("proposal")
        self.check("it is kept", number and self.file() == before, answer)
        self.hears("who could do it hears of it", mia.hears("proposes a change", start) or "", f"Tom .* {number}")
        self.hears("and lists it", mia.types("soulpanel proposals", "Tom"), "2 changes · .* · Settings · .* · for the sale")
        seen = hers.asks("proposal", proposal=number)
        price = next(one for one in seen["changes"] if one["path"] == "price")
        command = next(one for one in seen["changes"] if one["path"] == "command")
        self.check("with old and new", (price["now"], price["value"], price.get("can")) == (before["price"], 81, True), seen)
        no = does(his, "decide", proposal=number, yes=[{"index": price["index"], "version": price["version"]}], no=[])
        self.check("Tom does not agree with himself", no.get("refused") == "not-allowed", no)
        start = len(tom.lines)
        yes = [{"index": price["index"], "version": price["version"]}]
        answer = does(hers, "decide", proposal=number, yes=yes, no=[command["index"]], why="no commands")
        self.check("one yes, one no", results(answer) == {"shop": "saved"} and self.file()["price"] == 81, answer)
        self.check("the command stays", self.file()["command"] == before["command"], self.file())
        self.hears("Tom hears it", tom.hears("The reason", start) or "", "no commands")
        # What gives power, with two pairs of eyes.
        self.settings.write_text(self.settings.read_text().replace('power = "self"', 'power = "other"'))
        self.expect("soulpanel reload", "read again|loaded|Settings")
        version = hers.values()["command"]["version"]
        start = len(server.lines)
        answer = hers.saves(change("say two", version, "command"))
        self.check("nobody else may: it waits", answer.get("proposal") == number + 1, answer)
        for node in ("edit.shop", "power.shop", "approve.shop"):
            self.warden("allow", f"Tom soulpanel.{node}")
        start = len(tom.lines)
        waiting = hers.sends(save(change("say two", version, "command")))
        found = tom.hears("somebody else has to agree", start)
        self.check("Tom is asked", found, tom.lines[start:])
        self.check("nothing yet", self.file()["command"] == before["command"])
        tom.say("soulpanel allow")
        answer = hers.answer(waiting)
        self.check("with his yes it counts", results(answer) == {"shop": "saved"} and self.file()["command"] == "say two", answer)
        self.settings.write_text(self.settings.read_text().replace('power = "other"', 'power = "self"'))
        self.expect("soulpanel reload", "read again|loaded|Settings")
        # Back again.
        log = hers.asks("log", count=9, where={"kind": "change"})["log"]
        undo = next(one["number"] for one in log if "81" in one["detail"])
        self.hears("a change is taken back", mia.types(f"soulpanel undo {undo}", "taken back"), f"{undo} is taken back")
        self.check("the old price", self.file()["price"] == before["price"], self.file())
        self.hears("only once", mia.types(f"soulpanel undo {undo}", "taken back"), "already")
        # Whoever has not the right does not know the command.
        self.hears("not without the right", tom.types(f"soulpanel undo {undo}", "."), "^\\s*soulpanel undo")
        animal = {"plugin": "shop", "page": "animals", "object": "leo"}
        whole = hers.asks("page", **animal)
        answer = hers.saves(animal | {"remove": whole["version"]})
        self.check("an object is gone", results(answer) == {"shop": "saved"} and "leo" not in self.file()["animals"], answer)
        undo = next(one["number"] for one in hers.asks("log", count=3)["log"] if one.get("undo"))
        answer = does(hers, "undo", numbers=[undo])
        self.check("and comes back", results(answer) == {"shop": "saved"} and "leo" in self.file()["animals"], answer)
        same = {path: one["value"] for path, one in whole["values"].items() if "value" in one}
        now = {path: one["value"] for path, one in hers.asks("page", **animal)["values"].items() if "value" in one}
        self.check("as it was", now == same, (now, same))
        log = str(his.asks("log", count=50))
        self.check("Tom reads only what is his", "refused, " not in log and "leo" not in log and "proposal" in log, log)
        self.hears("the log in the game", mia.types("soulpanel log Tom", "Asked in|proposal"), "proposal|Asked")
        everything = str(self.journal())
        self.check("the log has all of it", all(word in everything for word in ("Asked in the game: yes, from Tom", "takes back", "opened")), everything[-800:])
        for node in ("propose.shop", "edit.shop", "power.shop", "approve.shop", "see.shop"):
            self.warden("forget", f"Tom soulpanel.{node}")
        self.warden("allow", "Tom soulpanel.role.shop")

    def buttons(self):
        mia, tom = self.mia, self.tom
        self.ends()
        self.warden("allow", "Tom soulpanel.use")
        self.warden("allow", "Tom soulpanel.see.shop")
        self.warden("forget", "Tom soulpanel.role.shop")
        his, hers = self.sits_down(tom), self.sits_down(mia)
        place = {"plugin": "shop", "page": "settings"}
        does = lambda page, button, **more: page.sends(save() | {"ask": "do", "button": button} | place | more)
        press = lambda *all, **more: all[0].answer(does(*all, **more))
        before = self.file()
        answer = press(hers, "suggest", values={"costs": 21})
        self.check("a button brings a value", answer.get("done", {}).get("values") == {"price": 42}, answer)
        self.check("which nobody has saved", self.file() == before)
        answer = press(hers, "suggest", values={"costs": 0})
        self.check("what is typed has to fit", answer.get("at", [{}])[0].get("path") == "costs", answer)
        answer = press(his, "suggest", values={"costs": 21})
        self.check("Tom may only look", answer.get("refused") == "not-allowed", answer)
        self.check("and the page says why", "soulpanel.do.shop.settings.suggest" in str(his.asks("page", **place)))
        self.warden("allow", "Tom soulpanel.do.shop")
        answer = press(self.sits_down(tom), "sell")
        self.check("power is another right", answer.get("refused") == "not-allowed", answer)
        start = len(mia.lines)
        waiting = does(hers, "sell")
        self.hears("the game asks first", mia.hears("Sell an egg", start) or "", "Sell an egg")
        mia.say("soulpanel allow")
        answer = hers.answer(waiting)
        self.check("then it is done", answer.get("done", {}).get("text") == "Sold.", answer)
        first, second = press(hers, "count"), press(hers, "count")
        self.check("the work goes on", first.get("order") and second.get("order"), (first, second))
        orders = hers.asks("orders")["orders"]
        self.check("and is found again", len(orders) == 2 and all("share" in one for one in orders), orders)
        self.check("not by Tom", his.asks("orders")["orders"] == [])
        self.check("nor stopped", his.asks("cancel", order=first["order"]).get("refused") == "not-found")
        self.check("she stops it", hers.asks("cancel", order=first["order"]) == {})
        until = time.monotonic() + 20
        ends = {}
        while time.monotonic() < until and len(ends) < 2:
            ends = {one["id"]: one["end"] for one in hers.asks("orders")["orders"] if "end" in one}
            time.sleep(0.5)
        self.check("one was stopped, one is done", ends == {first["order"]: "failed", second["order"]: "done"}, ends)
        some = hers.asks("read", paths=["price", "door.password", "none"], **place)
        self.check("single values can be read", some["values"]["price"]["value"] == before["price"] and "none" not in some["values"], some)
        self.check("but no secret", "value" not in some["values"].get("door.password", {}), some)
        log = [one["text"] for one in hers.asks("log", count=9)["log"]]
        self.check("the log names it", any("Sell an egg" in one for one in log), log)

    def files(self):
        mia, tom = self.mia, self.tom
        self.ends()
        for node in ("use", "see.shop"):
            self.warden("allow", f"Tom soulpanel.{node}")
        self.warden("forget", "Tom soulpanel.role.shop")
        his, hers = self.sits_down(tom), self.sits_down(mia)
        place = {"plugin": "shop", "page": "animals"}
        size = 64 << 10
        begins = lambda page, id, text, name="list.csv", block="bring": page.asks(
            "import", id=id, block=block, name=name, bytes=len(text), **place
        )
        piece = lambda page, id, text, at: page.asks(
            "import", id=id, at=at, piece={"bytes": base64.b64encode(text[at : at + size]).decode()}
        )
        ends = lambda page, id, text: page.asks("import", id=id, checksum=hashlib.sha256(text).hexdigest())
        confirms = lambda page, id, **more: page.sends(save() | {"ask": "do", "button": "bring", "file": id} | place)

        def brings(page, id, text):
            at = begins(page, id, text).get("at")
            while at is not None and at < len(text):
                at = piece(page, id, text, at).get("at")
            answer = ends(page, id, text)
            while "preview" not in answer and "refused" not in answer:
                answer = ends(page, id, text)
            return answer

        kept = self.plugins / "shop/.files"
        start = hers.asks("start")
        self.check("the start names the limits", start["files"] == {"most": 32 << 20, "piece": size}, start.get("files"))
        text = ("name,kind,weight\n" + "".join(f"animal {n} {'x' * 40},ape,{n + 1}\n" for n in range(1990))).encode()
        self.check("a file is taken", begins(hers, "a", text) == {"at": 0})
        self.check("the first piece", piece(hers, "a", text, 0) == {"at": size})
        self.check("it lies under a name of its own", [one.stat().st_size for one in kept.iterdir()] == [size] and "list" not in str(list(kept.iterdir())))
        hers.say(json.dumps({"again": True}))
        self.check("after a lost connection it goes on", begins(hers, "a", text) == {"at": size})
        self.check("with what is missing", piece(hers, "a", text, size) == {"at": len(text)})
        before = self.file()
        seen = brings(hers, "a", text)
        self.check("the plugin says what it would do", seen["preview"]["text"] == "1990 animals, 1990 new, 0 change" and seen["preview"]["mark"] == "careful", seen)
        self.check("and does nothing yet", self.file() == before)
        answer = hers.answer(confirms(hers, "a"))
        self.check("with a yes it does", "1990 animals" in str(answer.get("done")), answer)
        self.check("the table has them", hers.asks("list", block="all", **{"from": 0}, count=5, **place)["total"] == 1993)
        self.check("nothing of the file is left", not kept.exists() or not list(kept.iterdir()))
        # Whatever is wrong with a file ends it.
        for name, what in {"list.exe": text, "../../ops.csv.sh": text, "list.csv": b"", "big.csv": b" " * (300 << 10)}.items():
            answer = begins(hers, "b", what, name)
            self.check(f"{name} is not taken", answer.get("refused") == "invalid", answer)
        begins(hers, "c", b"leo,lion,1")
        piece(hers, "c", b"leo,lion,1", 0)
        self.check("a damaged file is refused", ends(hers, "c", b"leo,lion,2").get("refused") == "invalid")
        answer = brings(hers, "d", b"leo,tree,1")
        self.check("a wrong line is named", "Line 1" in answer.get("text", ""), answer)
        answer = begins(his, "e", text)
        self.check("Tom brings nothing", answer.get("refused") == "not-allowed", answer)
        # A file with power is asked about in the game.
        heavy = "Dumbo,zebra,6000".encode()
        seen = brings(hers, "f", heavy)
        self.check("one file can give more power than others", seen["preview"]["mark"] == "power" and "Dumbo" in str(seen["preview"]["blocks"]), seen)
        start = len(mia.lines)
        waiting = confirms(hers, "f")
        self.hears("the game names the file and what it does", mia.hears("list.csv", start) or "", "16 bytes: 1 animals, 1 new")
        self.check("nothing yet", "Dumbo" not in self.file()["animals"])
        mia.say("soulpanel allow")
        answer = hers.answer(waiting)
        self.check("then it is done", "done" in answer, answer)
        # A right that goes ends the file, and so does the end of the session.
        self.warden("allow", "Tom soulpanel.import.shop")
        his = self.sits_down(tom)
        begins(his, "g", text)
        self.check("Tom may now", piece(his, "g", text, 0) == {"at": size})
        self.warden("deny", "Tom soulpanel.import.shop.animals.bring")
        answer = piece(his, "g", text, size)
        self.check("not any more", answer.get("refused") == "not-allowed", answer)
        self.check("and his file is gone", not kept.exists() or not list(kept.iterdir()))
        begins(hers, "h", text)
        self.check("one is on its way", len(list(kept.iterdir())) == 1)
        mia.types("soulpanel end", "ended")
        time.sleep(1)
        self.check("it goes with the session", not kept.exists() or not list(kept.iterdir()))
        hers = self.sits_down(mia)
        # Out again.
        whole, given = b"", {}
        hers.asks("export", id="x", block="take", **place)
        while len(whole) < given.get("bytes", 1):
            answer = hers.asks("export", id="x", at=len(whole))
            if "file" not in answer:
                self.check("the file is being made", answer == {}, answer)
                continue
            given = answer["file"]
            whole += bytes.fromhex(answer["piece"])
        self.check("the list comes out", given["name"] == "animals.csv" and hashlib.sha256(whole).hexdigest() == given["checksum"], given)
        self.check("as it is", b"Dumbo,zebra,6000" in whole and whole.count(b"\n") == 1995, whole[:200])
        # All settings of one shop for the other one.
        values = hers.values()
        hers.saves(change(77, values["price"]["version"]))
        sheet = hers.asks("settings", plugin="shop")
        self.check("all settings are a text", '"price": 77' in sheet["text"] and "sesame" not in sheet["text"], sheet)
        self.check("that names what is not in it", [one["path"] for one in sheet["left"]] == ["door.password"], sheet["left"])
        text = sheet["text"].replace('"plugin": "shop"', '"plugin": "zoo"')
        self.check("it is for one plugin", hers.asks("settings", plugin="zoo", text=sheet["text"]).get("refused") == "invalid")
        found = hers.asks("settings", plugin="zoo", text=text)
        price = next(one for one in found["changes"] if one["path"] == "price")
        self.check("it is compared first", price["value"] == 77 and self.file("zoo")["price"] == price["now"] != 77, found)
        answer = hers.saves(*(change(one["value"], one["version"], one["path"], "zoo") for one in found["changes"] if one["mark"] == "normal"))
        self.check("and saved like anything else", results(answer) == {"zoo": "saved"} and self.file("zoo")["price"] == 77, answer)
        log = [one["text"] for one in hers.asks("log", count=40)["log"]]
        for word in ("Import animals: done", "a file was taken out", "settings were taken out"):
            self.check(f"the log: {word}", any(word in one for one in log), log)
        self.warden("forget", "Tom soulpanel.import.shop.animals.bring")
        for node in ("import.shop", "see.shop"):
            self.warden("forget", f"Tom soulpanel.{node}")
        self.warden("allow", "Tom soulpanel.role.shop")

    def several(self):
        """A button for several animals, and a price nobody has saved."""
        hers = self.sits_down(self.mia)
        place = {"plugin": "shop", "page": "animals"}
        found = hers.asks("list", block="all", **{"from": 0}, count=5, **place)
        seen = {row[0]: row[3]["version"] for row in found["rows"][:3]}
        names = list(seen)
        weighs = lambda: [self.animals()[name]["weight"] for name in names]
        before = weighs()
        presses = lambda objects: hers.answer(hers.sends(save() | {"ask": "do", "button": "feed", "objects": objects} | place))
        chosen = [{"object": name, "version": version} for name, version in seen.items()]
        chosen.insert(1, {"object": "nobody", "version": "1"})
        answer = presses(chosen)
        ends = [one.get("refused") for one in answer["done"]["objects"]]
        self.check("all but the one there is not are fed", ends == [None, "not-found", None, None], answer)
        time.sleep(1)
        self.check("and the file has it", weighs() == [weight + 1 for weight in before], (before, weighs()))
        answer = presses(chosen)
        ends = [one.get("refused") for one in answer["done"]["objects"]]
        self.check("who has seen something old feeds nobody", ends == ["conflict", "not-found", "conflict", "conflict"], answer)
        price = self.file()["price"]
        reads = lambda **typed: hers.asks("read", plugin="shop", page="settings", paths=["dozen", "price"], **{"with": typed})
        answer = reads(price=price + 5)
        self.check("a dozen with the typed price", answer["values"]["dozen"]["value"] == 12 * price + 60, answer)
        self.check("which nobody has saved", answer["values"]["price"]["value"] == price == self.file()["price"], answer)
        self.check("what gives power stays in the browser", reads(command="op Mia").get("refused") == "not-allowed")

    def website(self):
        browser, other, mia, tom = self.browser, self.other, self.mia, self.tom
        self.ends()
        self.warden("forget", "Tom soulpanel.role.shop")
        for node in ("see.shop", "propose.shop"):
            self.warden("allow", f"Tom soulpanel.{node}")
        self.lets_in(mia, browser)
        self.lets_in(tom, other)
        dialog = "document.querySelector('dialog[open]')"

        browser.go("shop", "settings")
        browser.press("Suggest a price")
        browser.order(until=f"!!{dialog}?.querySelector('input')")
        browser.order(type="7", into="dialog[open] input")
        browser.press("Suggest a price")
        self.check("a button proposes a value", browser.shows("It proposes 1 change"), browser.text())
        browser.press("Discard")
        browser.change("shop", "settings", price=12)
        self.check("it saves", browser.saves("shop"))
        browser.press("Count all eggs")
        self.check("work goes on, and the page says what came of it", browser.shows("There are 12 eggs."), browser.text())

        # What a mark of the server makes stricter is asked about in the game, for all of them at once.
        text = self.settings.read_text()
        self.settings.write_text(re.sub(r"^power = \[\]", 'power = ["shop.animals.feed"]', text, flags=re.M))
        self.expect("soulpanel reload", "read again|loaded|Settings")
        self.ends()
        self.lets_in(mia, browser)
        weighs = lambda: [self.animals()[name]["weight"] for name in ("leo", "max")]
        before = weighs()
        for word, more in (("refuse", 0), ("allow", 1)):
            browser.go("shop", "animals")
            browser.chooses("leo", "max")
            start = len(mia.lines)
            browser.press("Feed")
            browser.shows("leo and max", dialog)
            browser.press("Feed")
            asked = mia.hears("gives power over the server", start)
            self.check("the game asks", asked, mia.lines[start:])
            named = mia.hears("leo.*max", start)
            self.check("and names all of them", named, mia.lines[start:])
            mia.say(f"soulpanel {word}")
            done = browser.shows("done to 2 animals") if more else browser.shows("You have said no", "document.body")
            time.sleep(1)
            self.check(f"{word}: that counts", done and weighs() == [weight + more for weight in before], (before, weighs()))
            # WebKit gives no answer to an order that loads the page anew at once.
            browser.order(see="window.isOld = true, setTimeout(() => location.reload(), 100), 0")
            browser.order(until="!window.isOld && document.body.innerText.includes('leo')")
        self.settings.write_text(text)
        self.expect("soulpanel reload", "read again|loaded|Settings")

        self.ends()
        self.lets_in(mia, browser)
        self.lets_in(tom, other)
        price = self.file()["price"]
        other.change("shop", "settings", price=price + 9, name="Toms shop")
        other.press("Review and propose")
        other.order(type="for the sale", into="dialog[open] textarea")
        other.press("Propose 2 changes")
        self.check("he is told that somebody else decides", other.shows("Somebody else decides about it"), other.text())
        self.check("nothing has changed", self.file()["price"] == price, self.file())
        browser.go("proposals")
        self.check("she sees it with the reason", browser.shows("2 changes by Tom") and browser.shows("for the sale"), browser.text())
        browser.press("2 changes by Tom")
        browser.shows("What would change")
        for title, choice in (("Price of an egg", "Yes"), ("Name", "No")):
            group = f"[...document.querySelectorAll('.sp-decisions li')].find((li) => li.innerText.includes({json.dumps(title)}))"
            pick = f"[...{group}.querySelectorAll('label, button, [role=radio]')].find((one) => one.innerText.trim() === {json.dumps(choice)})"
            browser.order(until=f"!!{pick}")
            browser.order(see=f"{pick}.click()")
        browser.order(until="!!document.querySelector('form.sp-form textarea')")
        browser.order(type="the name stays", into="form.sp-form textarea")
        start = len(tom.lines)
        browser.press("Agree to 1 change, refuse 1")
        self.check("she decides about each", browser.shows("Decided"), browser.text())
        self.check("the price is saved, the name is not", self.reaches("price", price + 9) and self.file()["name"] != "Toms shop", self.file())
        self.hears("he hears the reason in the game", tom.hears("The reason", start) or "", "the name stays")
        browser.go("proposals")
        browser.shows("Changes that count")
        self.check("it waits no more", "by Tom" not in browser.text(), browser.text())
        for node in ("see.shop", "propose.shop"):
            self.warden("forget", f"Tom soulpanel.{node}")
        self.warden("allow", "Tom soulpanel.role.shop")

    def restart(self):
        browser, other, server = self.browser, self.other, self.server
        self.ends()
        self.lets_in(self.mia, browser)
        self.lets_in(self.tom, other)
        link = self.invites("soulpanel invite Lena shop 1d")
        browser.change("zoo", "settings", price=61)
        other.change("shop", "settings", price=62)
        kept = self.plugins / "soulpanel/sessions.json"
        self.check("only the server can read the file", kept.stat().st_mode & 0o777 == 0o600, oct(kept.stat().st_mode))
        server.stop()
        browser.shows("The connection to your server is lost")
        server.run()
        browser.until_gone("The connection to your server is lost")
        browser.save()
        self.check("nothing is changed before the person is back", browser.shows("in the game"), browser.text())
        self.mia, self.tom = self.joins("Mia"), self.joins("Tom")
        self.check("then it is", browser.saves("zoo") and self.file("zoo")["price"] == 61, self.file("zoo"))
        self.guest_in(link)
        # The permission plugin has forgotten everything, so Tom has no right any more.
        self.check("who has lost everything meanwhile is out", other.shows("type this in the game"), other.text())
        for node in ("use", "role.shop"):
            self.warden("allow", f"Tom soulpanel.{node}")
        server.stop()
        self.file_of_roles.write_text(ROLES.replace("edit.shop", "power.shop"))
        server.run()
        self.mia = self.joins("Mia")
        self.check("other roles after a restart: a new link", browser.shows("The connection to your server is lost"), browser.text())
        self.expect("soulpanel guest remove Lena", "Lena|no guest")
        server.expect("no session is open", "soulpanel sessions", "No session is open")


if __name__ == "__main__":
    trial.prepare()
    if "SKIP_BUILD" not in trial.os.environ:
        build("scripts/warden", "native")
    parts = sys.argv[1:] or ["roles", "two", "loses", "whitelist", "absent", "guests", "later", "asked", "buttons", "website", "files", "several", "restart"]
    people = People()
    people.run(*(getattr(people, part) for part in parts))
