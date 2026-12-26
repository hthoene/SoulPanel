#!/usr/bin/env python3
"""Moving objects by hand, sorting by several values and the areas of regions, from the browser to
the disk of a real server.

usage: trial_order.py [moves | conflicts | breaks | sorts | touch | areas] ...     all without a name

- moves       within a group, into another and into an empty one, and what the disk has afterwards
- conflicts   somebody else moves the same, in another browser or in the file
- breaks      undo, reload, and the connection or the server gone while something is saved
- sorts       by several values, compared with the file
- touch       a finger at 360 px
- areas       corners and outlines of regions. SOULGUARD names the package of SoulGuard, else it is left out

Builds everything first; SKIP_BUILD=1 uses what is there. PROFILE=trial builds the packages faster.
SHOTS names a folder for pictures. Not part of any check. By starting the server you accept
Minecraft's EULA (https://aka.ms/MinecraftEULA).
"""

import base64
import json
import os
import pathlib
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import trial
from bundle import DIST
from safety import Safety
from server import build, report
from trial import Player, service

SHOP = "shop-wasm"
WORLD = "minecraft:overworld"
KEYS = {"ArrowUp": 38, "ArrowDown": 40}


def contents():
    """What is for sale at first: a group without anything, and one that needs several pages."""
    ores, food = ["diamond", "gold", "iron", "coal"], ["bread", "cake", "pie"]
    items = {name: {"category": "ores", "price": 9.5, "place": 10 * at} for at, name in enumerate(ores, 1)}
    items |= {name: {"category": "food", "price": 3.0, "place": 10 * at} for at, name in enumerate(food, 1)}
    # Many have the same price, so that the second value decides.
    items |= {f"g{at:03}": {"category": "goods", "price": at * 7 % 5 + 0.5, "place": 10 * at} for at in range(1, 131)}
    titles = ["ores", "food", "goods", "fuel"]
    categories = {name: {"title": name.title(), "place": 10 * at} for at, name in enumerate(titles, 1)}
    return {"categories": categories, "items": items}


def differ(one, other):
    """Where two orders are not the same, in short."""
    return {
        group: (one.get(group, [])[:9], other.get(group, [])[:9])
        for group in {**one, **other}
        if one.get(group) != other.get(group)
    }


class Order(Safety):
    def __init__(self, name, *more):
        super().__init__(name, DIST / "shop-wasm.soul", DIST / "shop-visitor.soul", *more)
        self.goods = self.plugins / SHOP / "shop.json"
        self.fill()
        self.enter()
        self.small(False)

    # ---- the shop

    def fill(self, change=None):
        """The shop as at first, or with the file changed by hand while it is off."""
        self.expect(f"soulshale plugins disable {SHOP}", "disabled")
        self.goods.parent.mkdir(parents=True, exist_ok=True)
        now = change(json.loads(self.goods.read_text())) if change else contents()
        self.goods.write_text(json.dumps(now))
        self.expect(f"soulshale plugins enable {SHOP}", "enabled")

    def disk(self):
        """The items of each group that has some, in their order."""
        goods = json.loads(self.goods.read_text())
        found = {}
        for name in sorted(goods["categories"], key=lambda name: goods["categories"][name]["place"]):
            inside = [item for item in goods["items"] if goods["items"][item]["category"] == name]
            if inside:
                found[goods["categories"][name]["title"]] = sorted(inside, key=lambda item: goods["items"][item]["place"])
        return found

    def numbers(self):
        return {name: (item["category"], item["place"]) for name, item in json.loads(self.goods.read_text())["items"].items()}

    # ---- the page

    def table(self, browser=None, query=""):
        browser = browser or self.browser
        browser.go(SHOP, "items" + query)
        browser.order(until="!!document.querySelector('.sp-link-row')")
        if not query:
            browser.order(until="!!document.querySelector('.sp-grip:not([aria-disabled])')")

    def shown(self, browser=None):
        """The groups that have something, with what is in them."""
        rows = (browser or self.browser).order(
            see="""[...document.querySelectorAll('.sp-table tbody tr')].map((row) =>
                row.className === 'sp-group-row' ? [row.querySelector('th').firstChild.textContent] : row.dataset.id)"""
        )
        found, group = {}, None
        for row in rows:
            if isinstance(row, list):
                group = found.setdefault(row[0], [])
            else:
                group.append(row)
        return {title: ids for title, ids in found.items() if ids}

    def same(self, what, wanted):
        """The page has this order, after a moment at most."""
        seen = [self.shown()]
        for _ in range(20):
            if seen[-1] == wanted:
                break
            time.sleep(0.15)
            if (now := self.shown()) != seen[-1]:
                seen.append(now)
        if len(seen) > 1 and seen[-1] == wanted:
            print("     only after", [differ(one, wanted) for one in seen[:-1]])
        self.check(what, seen[-1] == wanted, differ(seen[-1], wanted))

    def key(self, name, *keys, browser=None):
        """Presses keys on the grip of an object."""
        browser = browser or self.browser
        for key in keys:
            browser.order(see=f"document.getElementById('grip:{name}').focus()")
            for kind in ("rawKeyDown", "keyUp"):
                with_ = {"type": kind, "key": key, "code": key, "windowsVirtualKeyCode": KEYS[key]}
                browser.order(call="Input.dispatchKeyEvent", **{"with": with_})
            time.sleep(0.05)

    def middle(self, find):
        self.browser.order(see=f"{find}.scrollIntoView({{ block: 'center' }})")
        time.sleep(0.2)
        see = f"(({{ x, y, width, height }}) => [x + width / 2, y + height / 2, height])({find}.getBoundingClientRect())"
        return self.browser.order(see=see)

    def drag(self, name, behind, finger=False):
        """Takes an object by its grip and drops it on the lower part of a row."""
        row = f"""document.querySelector('.sp-table tr[data-id={json.dumps(behind)}]')"""
        self.middle(row)
        x, y, _ = self.browser.order(
            see=f"(({{ x, y, width, height }}) => [x + width / 2, y + height / 2, 0])(document.getElementById('grip:{name}').getBoundingClientRect())"
        )
        _, to, height = self.browser.order(
            see=f"(({{ x, y, width, height }}) => [x, y + height / 2, height])({row}.getBoundingClientRect())"
        )
        to += height / 4
        for step in range(11):
            at = {"x": x, "y": y + (to - y) * min(step, 9) / 9}
            if finger:
                kind = "touchEnd" if step == 10 else "touchMove" if step else "touchStart"
                order = {"type": kind, "touchPoints": [] if step == 10 else [at]}
                self.browser.order(call="Input.dispatchTouchEvent", **{"with": order})
            else:
                if step == 0:
                    self.browser.order(call="Input.dispatchMouseEvent", **{"with": at | {"type": "mouseMoved"}})
                kind = "mouseReleased" if step == 10 else "mouseMoved" if step else "mousePressed"
                order = at | {"type": kind, "button": "left", "buttons": int(step < 10), "clickCount": 1}
                self.browser.order(call="Input.dispatchMouseEvent", **{"with": order})
            # A finger is told of less often while the page may still scroll.
            time.sleep(0.05)
            if step == 9:
                self.shot(f"drag-{name}")
        time.sleep(0.2)

    def press_on(self, find):
        """The mouse on what `find` gives."""
        self.browser.order(until=f"!!{find}")
        x, y, _ = self.middle(find)
        for kind in ("mouseMoved", "mousePressed", "mouseReleased"):
            order = {"type": kind, "x": x, "y": y, "button": "left" if kind != "mouseMoved" else "none", "clickCount": 1}
            self.browser.order(call="Input.dispatchMouseEvent", **{"with": order})
        time.sleep(0.3)

    def menu(self, name, *labels):
        """Chooses in the menu of an object."""
        self.press_on(f"""document.querySelector('[aria-label="More for {name}"]')""")
        for label in labels:
            fits = f"one.textContent.trim().startsWith({json.dumps(label)}) && one.checkVisibility()"
            self.press_on(f"[...document.querySelectorAll('[role^=menuitem]')].findLast((one) => {fits})")

    def shot(self, name):
        if folder := os.environ.get("SHOTS"):
            pathlib.Path(folder).mkdir(parents=True, exist_ok=True)
            picture = self.browser.order(call="Page.captureScreenshot")["data"]
            pathlib.Path(folder, f"{name}.png").write_bytes(base64.b64decode(picture))

    def lands(self, what):
        """Saves, and compares the page with the disk, now and after the plugin has started again."""
        wanted = self.shown()
        self.browser.save()
        self.check(f"{what}: is saved", self.saved())
        self.check(f"{what}: the disk has the order of the page", self.disk() == wanted, differ(self.disk(), wanted))
        self.same(f"{what}: the page still shows it", wanted)
        self.check(f"{what}: nobody is told of their own change", "This list has changed" not in self.browser.text(), "a notice")
        self.again()
        self.same(f"{what}: so it is after a restart of the plugin", wanted)

    def again(self):
        """The plugin starts anew, and the page asks it anew."""
        self.expect(f"soulshale plugins disable {SHOP}", "disabled")
        self.expect(f"soulshale plugins enable {SHOP}", "enabled")
        self.reload()

    def reload(self):
        self.browser.order(see="location.reload()")
        time.sleep(0.5)
        self.browser.order(until="!!document.querySelector('.sp-grip:not([aria-disabled])')")

    def settles(self):
        """Until nothing is being saved any more; saves what the page still has."""
        place = "document.querySelector('.sp-bar-place')"
        self.browser.order(
            until=f"document.body.innerText.includes('Connected') && !/Saving|broke|written|Asking/.test({place}.innerText)"
        )
        time.sleep(0.5)
        button = "[...document.querySelectorAll('.sp-bar-place button')].some((one) => one.innerText.trim() === 'Review and save' && !one.disabled)"
        if self.browser.order(see=button):
            self.browser.save()
            self.saved()

    def start(self):
        self.fill()
        self.table()
        self.reload()
        # The groups have their ids as titles until the names of the categories are there.
        self.browser.order(until="[...document.querySelectorAll('.sp-group-row th')].some((one) => one.firstChild.textContent === 'Ores')")

    def moved(self, item, category, place):
        """Another plugin moves something."""
        self.expect(f"shop-visitor move {SHOP} {item} {category} {place}", f"has moved {item}")
        time.sleep(1.5)

    def saved(self):
        return self.browser.shows("Saved", "document.querySelector('.sp-bar-place')")

    # ---- what is tried

    def moves(self):
        self.start()
        self.same("the page has the order of the file", self.disk())
        before = self.numbers()
        self.key("coal", "ArrowUp", "ArrowUp")
        self.check("two up", self.shown()["Ores"] == ["diamond", "coal", "gold", "iron"], self.shown()["Ores"])
        self.drag("diamond", "iron")
        self.check("dragged to the end", self.shown()["Ores"] == ["coal", "gold", "iron", "diamond"], self.shown()["Ores"])
        self.shot("moved")
        self.lands("within a group")
        changed = [name for name, at in self.numbers().items() if before[name] != at]
        self.check("only what was moved has another number", sorted(changed) == ["coal", "diamond"], changed)

        self.drag("gold", "bread")
        self.check("in another group", self.shown()["Food"] == ["bread", "gold", "cake", "pie"], differ(self.shown(), {}))
        self.lands("into another group")
        self.menu("pie", "Move to another category", "Fuel")
        self.check("in the empty group", self.shown().get("Fuel") == ["pie"], differ(self.shown(), {}))
        self.lands("into an empty group")
        self.menu("g130", "Move to the top")
        self.key("g001", "ArrowDown")
        self.check("among many", self.shown()["Goods"][:3] == ["g130", "g002", "g001"], self.shown()["Goods"][:4])
        self.lands("among many")

    def conflicts(self):
        browser = self.browser
        for choice in ("Keep mine", "Take theirs"):
            self.start()
            # To the top for one of them, and one up for the other.
            self.key("coal", "ArrowUp", "ArrowUp", "ArrowUp")
            self.moved("coal", "ores", 25)
            theirs = self.disk()
            self.check(f"{choice}: the other one is there first", theirs["Ores"] == ["diamond", "gold", "coal", "iron"], theirs["Ores"])
            self.check(f"{choice}: the page sees it by itself", browser.shows("needs your decision"))
            self.check(f"{choice}: the row says so", browser.shows("Somebody else has moved this as well"))
            self.shot("conflict")
            browser.press("Review and save")
            browser.shows(choice)
            self.shot("conflict-review")
            self.check(f"{choice}: nothing is written over", self.disk() == theirs, differ(self.disk(), theirs))
            browser.press(choice)
            if choice == "Keep mine":
                browser.press("Save ")
                self.saved()
                self.check(f"{choice}: mine is there", self.shown()["Ores"][0] == "coal", self.shown()["Ores"])
            else:
                self.same(f"{choice}: theirs is there", theirs)
            self.same(f"{choice}: the page has the order of the disk", self.disk())

        # The same into two groups.
        self.start()
        self.drag("coal", "bread")
        self.moved("coal", "goods", 5)
        self.check("moved into two groups: a conflict", browser.shows("need your decision") if "need your" in browser.text() else browser.shows("needs your decision"))
        browser.press("Review and save")
        browser.shows("Take theirs")
        self.shot("conflict-groups")
        browser.press("Take theirs")
        time.sleep(0.5)
        if "Take theirs" in browser.text():
            browser.press("Take theirs")
        self.same("theirs is taken as a whole", self.disk())

        # Others move something else: both hold.
        self.start()
        self.key("coal", "ArrowUp")
        self.moved("cake", "food", 5)
        browser.save()
        self.check("another move is no conflict", self.saved())
        both = self.disk()
        self.check("both moves are there", (both["Ores"][2], both["Food"][0]) == ("coal", "cake"), both)
        self.reload()
        self.same("and on the page", both)

        # Changed by hand in the file while the plugin was off, and nobody tells the page.
        self.start()
        self.key("coal", "ArrowUp")

        def by_hand(goods):
            goods["items"]["coal"]["place"] = 5
            return goods

        self.fill(by_hand)
        self.check("a change of the file is found", browser.shows("needs your decision"), browser.text())
        browser.press("Review and save")
        browser.shows("Keep mine")
        self.check("and not written over", self.numbers()["coal"] == ("ores", 5), self.numbers()["coal"])
        browser.press("Take theirs")
        time.sleep(0.5)
        self.same("the page has the order of the file", self.disk())

        # Somebody writes into the file while the plugin runs: it must not lose what they wrote.
        self.start()
        text = self.goods.read_text().replace('"price": 9.5', '"price": 9.75')
        self.goods.write_text(text)
        self.key("coal", "ArrowUp")
        browser.save()
        self.check("a file edited meanwhile: the page does not call it saved", browser.shows("somebody has edited shop.json"), browser.text())
        self.shot("file-by-hand")
        said = browser.order(see="document.querySelector('.sp-bar-place').innerText")
        print("    ", said.replace("\n", " "))
        self.check("the file stays as it was edited", self.goods.read_text() == text, "it was written over")

    def breaks(self):
        browser = self.browser
        self.start()
        first = self.shown()
        self.key("coal", "ArrowUp")
        self.drag("gold", "bread")
        self.menu("coal", "Undo the move")
        time.sleep(0.3)
        self.check("one move is undone", self.shown()["Ores"] == ["diamond", "iron", "coal"], self.shown())
        browser.press("Discard")
        time.sleep(0.5)
        if self.shown() != first:
            browser.press("Discard")
        self.same("all are undone", first)
        self.key("coal", "ArrowUp")
        self.drag("gold", "bread")
        wanted = self.shown()
        self.reload()
        self.same("unsaved moves survive a reload", wanted)

        # The service goes at the moment of saving.
        browser.press("Review and save")
        browser.press("Save ")
        self.service.process.kill()
        self.service.process.wait()
        time.sleep(2)
        self.shot("no-connection")
        self.service = service(self.port)
        self.settles()
        time.sleep(1.5)
        self.same("the connection broke while saving: the page has the moves", wanted)
        self.check("and so has the disk", self.disk() == wanted, differ(self.disk(), wanted))

        # And the server.
        self.key("iron", "ArrowUp")
        wanted = self.shown()
        browser.press("Review and save")
        browser.press("Save ")
        self.server.kill()
        self.server.run()
        self.mia = Player(self.server, "Mia")
        self.enter(again=True)
        self.table()
        time.sleep(1)
        self.shot("server-again")
        self.same("the server was killed while saving: the page has the move", wanted)
        self.settles()
        time.sleep(1.5)
        self.check("and it gets to the disk", self.disk() == wanted, differ(self.disk(), wanted))

    def sorts(self):
        browser = self.browser
        self.start()
        items = json.loads(self.goods.read_text())["items"]

        def pages():
            found = []
            while True:
                rows = browser.order(see="[...document.querySelectorAll('.sp-link-row')].map((row) => row.dataset.id)")
                found += rows
                more = browser.order(see="[...document.querySelectorAll('.sp-table nav button, .sp-table nav a')].findLast((one) => /next/i.test(one.textContent + one.ariaLabel) && !one.disabled && one.ariaDisabled !== 'true')?.click() === undefined && location.hash")
                time.sleep(0.6)
                after = browser.order(see="[...document.querySelectorAll('.sp-link-row')].map((row) => row.dataset.id)")
                if after == rows:
                    return found, more

        def head(title, shift):
            find = f"[...document.querySelectorAll('.sp-table thead button')].find((one) => one.textContent.trim().startsWith({json.dumps(title)}))"
            browser.order(until=f"!!{find}")
            browser.order(see=f"{find}.dispatchEvent(new MouseEvent('click', {{ bubbles: true, shiftKey: {json.dumps(shift)} }}))")
            time.sleep(0.6)

        for clicks, key in [
            ([("Price", False), ("Place", True), ("Place", True)], lambda one: (one["price"], -one["place"])),
            ([("Category", False), ("Price", True), ("Price", True), ("Place", True)], lambda one: (one["category"], -one["price"], one["place"])),
            ([("Price", False), ("Price", False), ("Category", True), ("Place", True)], lambda one: (-one["price"], one["category"], one["place"])),
        ]:
            self.table()
            for click in clicks:
                head(*click)
            found, where = pages()
            wanted = sorted(items, key=lambda name: key(items[name]))
            wrong = next((at for at, pair in enumerate(zip(found, wanted)) if pair[0] != pair[1]), None)
            seen = (len(found), len(wanted), wrong, found[:12], wanted[:12])
            self.check(f"sorted by {where}, {len(found)} rows", [key(items[one]) for one in found] == [key(items[one]) for one in wanted], seen)
            self.shot("sorted")
        self.check("the page says why nothing can be moved", "own order" in browser.text(), browser.text())
        browser.press("show their own order")
        browser.order(until="!!document.querySelector('.sp-grip:not([aria-disabled])')")
        self.same("and leads back", self.disk())

    def small(self, on=True):
        width, height = (360, 780) if on else (1280, 860)
        screen = {"width": width, "height": height, "deviceScaleFactor": 1 + on, "mobile": on}
        self.browser.order(call="Emulation.setDeviceMetricsOverride", **{"with": screen})
        self.browser.order(call="Emulation.setTouchEmulationEnabled", **{"with": {"enabled": on}})

    def fits(self, what):
        wide = self.browser.order(see="[document.documentElement.scrollWidth, innerWidth]")
        self.check(f"{what} fits into 360 px", wide[0] <= wide[1] == 360, wide)

    def touch(self):
        self.small()
        try:
            self.start()
            self.fits("the table")
            self.drag("coal", "diamond", finger=True)
            self.check("a finger moves it", self.shown()["Ores"][:2] == ["diamond", "coal"], self.shown()["Ores"])
            self.drag("iron", "bread", finger=True)
            self.check("into another group", self.shown()["Food"][:2] == ["bread", "iron"], self.shown()["Food"])
            self.browser.press("Review and save")
            time.sleep(0.4)
            self.shot("touch-review")
            self.fits("the summary")
            self.browser.order(see="document.querySelector('dialog[open]')?.querySelector('button')?.click()")
            self.table()
            self.lands("with a finger")
        finally:
            self.small(False)

    def areas(self):
        browser, guard = self.browser, self.server
        run = lambda command, pattern="is a region now|place now": self.expect(command, pattern)
        run("rg define inn -w world -b 0,60,0,9,70,9")
        run("rg define park -w world -b 100,60,100,120,70,120")

        # Whoever owns one is a player and no number.
        run("rg addowner inn Mia -w world", "Mia|owner")
        browser.go("soulguard", "regions")
        self.check("a table names the people in it", browser.shows("Mia", "document.querySelector('main table')"), browser.text())

        def info(name):
            start = guard.say(f"rg info {name} -w world")
            time.sleep(1)
            return " ".join(guard.lines[start:])

        def opens(name):
            browser.go("soulguard", "regions", f"{WORLD} {name}".replace(" ", "%20").replace(":", "%3A"))
            browser.order(until=f"""document.querySelector('h1')?.innerText.includes({json.dumps(name)}) && !!document.querySelector('.sp-area')""")

        def corner(axis, which, value):
            browser.order(type=str(value), into=f'[aria-label="{axis} of the {which} corner"]')

        def saved():
            browser.save()
            return browser.shows("Saved", "document.querySelector('.sp-bar-place')")

        opens("inn")
        self.shot("area-inn")
        corner("X", "second", 24)
        corner("Y", "first", 50)
        self.check("the size while typing", browser.shows("25 × 21 × 10 blocks"))
        self.check("another corner is saved", saved())
        said = info("inn")
        self.check("/rg info says the same", "0,50,0" in said.replace(", ", ",") and "24,70,9" in said.replace(", ", ","), said)

        corner("X", "second", "")
        browser.press("Review and save")
        time.sleep(0.4)
        self.shot("area-missing")
        self.check("a missing corner has its reason", browser.shows("needs three whole numbers"), browser.text())
        browser.order(see="document.querySelector('dialog[open]')?.close()")
        corner("X", "second", 24)
        browser.order(type="minecraft:the_nether", into=".sp-area input")
        browser.save()
        self.check("another world is refused with its reason", browser.shows("stays there"), browser.text())
        browser.order(see="document.querySelector('dialog[open]')?.close()")
        self.check("what was typed stays", browser.order(see="document.querySelector('.sp-area input').value") == "minecraft:the_nether", "")
        self.shot("area-refused")
        browser.press("Discard")
        time.sleep(0.5)

        # Somebody else is faster, with the command.
        corner("Z", "second", 30)
        run("rg redefine inn -w world -b 1,61,1,8,69,8")
        self.check("another place meanwhile is a conflict", browser.shows("needs your decision"), browser.text())
        self.shot("area-conflict")
        browser.press("Take theirs")
        time.sleep(0.5)
        value = browser.order(see="document.querySelector('[aria-label=\"Z of the second corner\"]').value")
        self.check("theirs is taken", value == "8", value)

        # An outline cannot be made with a command without SoulEdit, but it can stand in the file.
        run("rg save", "saved|written|Saved")
        file = self.plugins / "soulguard/worlds/world/regions.yml"
        points = "".join(f"{{x: {x}, z: {z}}}, " for x, z in [(100, 100), (120, 100), (100, 120)])
        park = f"park:\n        type: poly2d\n        min-y: 60\n        max-y: 70\n        points: [{points[:-2]}]\n        priority: 0\n"
        text = file.read_text()
        file.write_text(re.sub(r"park:\n(        .*\n)+", park, text))
        run("rg load -f", "loaded|read")
        opens("park")
        browser.order(until="!!document.querySelector('.sp-area textarea')")
        lines = "document.querySelector('.sp-area textarea')?.value"
        self.check("the corners of an outline", browser.order(see=lines) == "100, 100\n120, 100\n100, 120", browser.order(see=lines))
        browser.order(type="100, 100\n120, 100", into=".sp-area textarea")
        browser.save()
        self.check("two corners are not enough", browser.shows("at least three corners"), browser.text())
        browser.order(see="document.querySelector('dialog[open]')?.close()")
        browser.order(type="100, 100\n130, 100\n130, 125\n100 120", into=".sp-area textarea")
        self.shot("area-outline")
        self.check("another outline is saved", saved())
        said = info("park")
        self.check("/rg info says the same", "130" in said and "125" in said, said)
        run("rg save", "saved|written|Saved")
        said = file.read_text()
        self.check("and so does the file", all(f"x: {x}, z: {z}" in said for x, z in [(130, 100), (130, 125), (100, 120)]), said)


def main(names):
    guard = os.environ.get("SOULGUARD")
    parts = ["moves", "conflicts", "breaks", "sorts", "touch", *(["areas"] if guard else [])]
    if set(names) - {*parts, "areas"}:
        sys.exit(__doc__)
    names = names or parts
    trial.prepare()
    build("examples/shop-wasm", "native")
    build("examples/shop-visitor", "native")
    if len(names) > 1:
        # Each with a server of its own, three at a time.
        def one(name):
            env = os.environ | {"SKIP_BUILD": "1"}
            done = subprocess.run([sys.executable, __file__, name], env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
            report(f"---- {name}\n{done.stdout}")
            return name if done.returncode else None

        with ThreadPoolExecutor(3) as pool:
            failed = [name for name in pool.map(one, names) if name]
        sys.exit(f"failed: {', '.join(failed)}" if failed else 0)
    order = Order(names[0], *([pathlib.Path(guard)] if guard and names == ["areas"] else []))
    order.run(getattr(order, names[0]))


if __name__ == "__main__":
    main(sys.argv[1:])
