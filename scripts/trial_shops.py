#!/usr/bin/env python3
"""The example shops, in Java and in the sandbox, on real servers: the test kit for pages, and the
servers killed while they save.

usage: trial_shops.py [java | wasm]...

Both run side by side if none is named. Builds the packages first; SKIP_BUILD=1 uses those in dist/.
By starting the servers you accept Minecraft's EULA (https://aka.ms/MinecraftEULA). JAVA_HOME names a
JDK of version 25 or newer for the one in Java. KILLS says how often each server is killed, 5 times
without it. LAYER names a folder with the WebAssembly layer to use instead of the one of the server.
WRITE_DOWN names a folder for what the test kit and the shops say to each other, a folder in it for each.
"""

import os
import pathlib
import random
import re
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import java
from project import ROOT, WASM_WAITS
from server import Server, build, report

KILLS = int(os.environ.get("KILLS", "5"))


def ask(server, command, pattern, seconds=30):
    """The answer, however late the plugin starts."""
    end = time.monotonic() + seconds
    while True:
        start = server.say(command)
        time.sleep(0.5)
        if line := next((l for l in server.lines[start:] if re.search(pattern, l)), None):
            return line
        if time.monotonic() > end:
            server.kill()
            sys.exit(f"{command}: no line like {pattern!r}:\n" + "\n".join(server.lines[-20:]))


def trial(kind, shop):
    """What went wrong with one of them."""
    plugin = f"shop-{kind}"
    server = Server()
    files = {"plugins": [ROOT / "dist/shop-visitor.soul"]}
    if kind == "java":
        files["plugins"] += [java.layer(), shop]
        folder, file = "plugins/Shop-Java", "shop.yml"
    else:
        layer = os.environ.get("LAYER")
        files["plugins/wasm"] = [*(sorted(pathlib.Path(layer).iterdir()) if layer else []), shop]
        folder, file = None, "config.toml"
    server.start(f"shops-{kind}", files)
    if folder is None:
        folder = next(server.folder.glob("plugins/**/config.toml")).parent.relative_to(server.folder)

    ask(server, f"shop-visitor price {plugin}", rf"TRIAL {plugin} costs \d")
    line = ask(server, f"shop-visitor both {plugin}", rf"TRIAL {plugin} (answers|does not answer) both")
    server.check("version 1.0 and the draft 0.2 answer the same", "0 differ" in line, line)
    for number in range(1, KILLS + 1):
        start = server.say(f"shop-visitor hammer {plugin}")
        server.wait_for(rf"TRIAL {plugin} saved", 30, start)
        time.sleep(random.uniform(0, 1.5))
        server.kill()
        said = [re.search(rf"TRIAL {plugin} saved (\d+)", line) for line in list(server.lines)]
        saved = max(int(found[1]) for found in said if found)
        server.run()
        line = ask(server, f"shop-visitor price {plugin}", rf"TRIAL {plugin} costs \d")
        there = int(re.search(r"costs (\d+)", line)[1])
        # One more can be on the disk whose answer nobody has read any more.
        right = saved <= there <= saved + 1
        server.check(f"kill {number}: {saved} was called saved, {there} is there", right, "wrong")

    written = os.environ.get("WRITE_DOWN")
    written = f" {pathlib.Path(written).resolve() / plugin}" if written else ""
    start = server.say(f"shop-visitor try {plugin} {folder} {file}{written}")
    over = server.wait_for(rf"TRIAL {plugin} is over", 300, start)
    for line in server.lines[start:]:
        if "FAULT" in line:
            report("    ", line)
    told = any(f"TRIAL {plugin} tells a change" in line for line in server.lines)
    server.check("changes are told as events", told, "none was heard")
    server.check("the test kit finds nothing", over.endswith("with 0 faults"), over)
    server.stop()
    return server.failed


def main():
    kinds = sys.argv[1:] or (["java"] if WASM_WAITS else ["java", "wasm"])
    if not set(kinds) <= {"java", "wasm"}:
        sys.exit(__doc__)
    # Side by side, since the one for the sandbox takes longest.
    packages = {"examples/shop-visitor": "native"}
    shops = {}
    if "wasm" in kinds:
        packages["examples/shop-wasm"] = "wasm"
        shops["wasm"] = ROOT / "dist/shop-wasm.wasm"
    with ThreadPoolExecutor() as pool:
        list(pool.map(build, packages, packages.values()))
    if "java" in kinds:
        shops["java"] = java.plugin(ROOT / "examples/shop-wasm/java")
    failed = []

    def one(kind):
        # Whatever ends it early has to count as well.
        failed.append(kind)
        try:
            if not trial(kind, shops[kind]):
                failed.remove(kind)
        except SystemExit as end:
            report("FAILED", kind, end)

    threads = [threading.Thread(target=one, args=(kind,)) for kind in kinds]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    sys.exit(f"failed: {', '.join(failed)}" if failed else 0)


if __name__ == "__main__":
    main()
