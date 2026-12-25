#!/usr/bin/env python3
"""The licences of everything by others that is in the service and its website, as one text. They ask
for it wherever their work is handed on. The website delivers it as licences.txt.

usage: licences.py <folder with the installed packages of the site>"""

import json
import pathlib
import re
import sys

from project import ROOT, run

NAMES = re.compile(r"^(licen[cs]e|copying|notice|unlicense)", re.IGNORECASE)
SERVICE = "soulpanel-service"


def texts(folder):
    files = [f for f in sorted(folder.iterdir()) if f.is_file() and NAMES.match(f.name)]
    return "\n\n".join(f.read_text(errors="replace").strip() for f in files)


def crates():
    """What the program is made of, without tools and tests."""
    tree = run(
        "cargo", "tree", "--locked", "-p", SERVICE, "-e", "normal", "--prefix=none",
        "--format={p}", "--target=x86_64-unknown-linux-musl",
    )  # fmt: skip
    used = {tuple(line.split()[:2]) for line in tree.splitlines() if line}
    metadata = json.loads(run("cargo", "metadata", "--locked", "--format-version=1"))
    for package in metadata["packages"]:
        if package["source"] and (package["name"], f"v{package['version']}") in used:
            folder = pathlib.Path(package["manifest_path"]).parent
            yield package["name"], package["version"], package["license"], folder


def packages(installed):
    """What the browser gets: the packages the site needs, and what those need."""
    left = list(json.loads((ROOT / "site/package.json").read_text())["dependencies"])
    seen = set()
    while left:
        name = left.pop()
        folder = installed / name
        if name in seen or not folder.is_dir():
            continue
        seen.add(name)
        package = json.loads((folder / "package.json").read_text())
        left += package.get("dependencies", {})
        yield name, package["version"], package.get("license", ""), folder


def main():
    parts = ["SoulPanel is under the Apache License 2.0, https://github.com/hthoene/SoulPanel. In it is:"]
    missing = []
    for name, version, licence, folder in [*sorted(crates()), *sorted(packages(pathlib.Path(sys.argv[1])))]:
        text = texts(folder)
        if not text:
            missing.append(name)
        parts.append(f"{'=' * 80}\n{name} {version}: {licence}\n\n{text}".rstrip())
    print("\n\n".join(parts))
    if missing:
        print("without a text of their own:", ", ".join(missing), file=sys.stderr)


main()
