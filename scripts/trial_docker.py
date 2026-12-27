#!/usr/bin/env python3
"""The Compose files of deploy/ as people use them, with Docker: one on a machine where nothing runs yet,
one behind a web server and with a password. Each with a session in a browser and restarts meanwhile.

usage: trial_docker.py [alone | behind | arm] ...     all of them without a name

Takes the image from target/image/soulpanel.tar (scripts/image.sh archive) through a registry on this
machine, so that everything is fetched as from the public one. Beside it stands `game`, the example of
soulpanel-service. Needs Docker with Compose, skopeo, Node.js, a
Chrome, PLAYWRIGHT (the folder of the package playwright-core), and the ports 80, 443, 5000 and 8080.
.github/workflows/docker.yml runs it.
"""

import asyncio
import json
import os
import pathlib
import re
import shutil
import ssl
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request

from project import ROOT, TARGET
from server import end, environment, report
from trial import Browser, Program

IMAGE = "localhost:5000/soulpanel"
FOLDER = TARGET / "docker-trial"
GAME = TARGET / "image/game"
OPERATOR = "Mia Example\n1 Example Road\nmia@example.org\nThe machine stands at: Example Hosting"
PASSWORD = "open $esame, please"
TOKENS = ["first-token-0123456789", "second-token-0123456789"]
# The certificates here are those of Caddy's own authority.
UNCHECKED = ssl._create_unverified_context()
failed = []


def check(what, is_right, seen=None):
    if not is_right:
        failed.append(what)
    report("ok " if is_right else "FAILED", what if is_right else f"{what}: {seen}")


def run(*command, folder=FOLDER, may_fail=False):
    # Compose takes a variable that is set before the one in `.env`.
    done = subprocess.run(command, cwd=folder, env=environment(), capture_output=True, text=True)
    if done.returncode and not may_fail:
        sys.exit(f"{' '.join(map(str, command))} failed:\n{done.stdout}{done.stderr}")
    return done.stdout + done.stderr


def compose(*command, **more):
    return run("docker", "compose", *command, **more)


def folder_with(file, env):
    """What somebody has who follows the guide: one file, and what is theirs."""
    shutil.rmtree(FOLDER, ignore_errors=True)
    FOLDER.mkdir(parents=True)
    shutil.copy(ROOT / "deploy" / file, FOLDER / "compose.yaml")
    (FOLDER / ".env").write_text(env)


def get(address, **headers):
    """Status, headers and text of an answer."""
    request = urllib.request.Request(address, headers={k.replace("_", "-"): v for k, v in headers.items()})
    try:
        with urllib.request.urlopen(request, context=UNCHECKED, timeout=10) as answer:
            return answer.status, answer.headers, answer.read().decode()
    except urllib.error.HTTPError as error:
        return error.code, error.headers, error.read().decode()
    except OSError as error:
        return 0, {}, str(error)


def wait_for(what, find, seconds=60):
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        if found := find():
            return found
        time.sleep(0.5)
    sys.exit(f"not within {seconds} s: {what}\n{compose('ps', '-a')}{compose('logs')}")


def logs():
    return compose("logs", "soulpanel")


def make_way(name):
    """Some of GitHub's machines have a program of their own at port 443 of 127.0.0.2, so nobody else
    gets that port for all addresses. There Caddy takes it for localhost alone."""
    ports = json.loads(compose("config", "--format", "json"))["services"]["caddy"]["ports"]
    wide = [f"{one['published']}/{one['protocol']}" for one in ports if "host_ip" not in one]
    check(f"{name}: Caddy is there for everybody", wide == ["80/tcp", "443/tcp", "443/udp"], ports)
    if held := run("ss", "-Hltn", "( sport = :80 or sport = :443 )").strip():
        report("   ", f"taken already, so only for localhost: {held}")
        near = [f'"{host}:{port}"' for host in ("127.0.0.1", "[::1]") for port in ("80:80", "443:443", "443:443/udp")]
        text = f"services: {{ caddy: {{ ports: !override [{', '.join(near)}] }} }}\n"
        (FOLDER / "compose.override.yaml").write_text(text)


def inspect(service):
    name = compose("ps", "-aq", service).strip()
    return json.loads(run("docker", "inspect", name))[0]


def plain_way(port):
    """A port that leads through the encryption of the proxy, for the game server of the example,
    which has none."""

    async def hand_on(source, target):
        try:
            while data := await source.read(65536):
                target.write(data)
                await target.drain()
        except OSError:
            pass
        target.close()

    async def take(near, back):
        try:
            far, on = await asyncio.open_connection("127.0.0.1", port, ssl=UNCHECKED, server_hostname="localhost")
        except OSError:
            back.close()
            return
        await asyncio.gather(hand_on(near, on), hand_on(far, back))

    # One thread for both directions: a connection of `ssl` that one thread reads while another writes
    # sometimes sends nothing any more.
    loop = asyncio.new_event_loop()
    threading.Thread(target=loop.run_forever, daemon=True).start()
    listener = asyncio.run_coroutine_threadsafe(asyncio.start_server(take, "127.0.0.1", 0), loop).result()
    return listener.sockets[0].getsockname()[1]


def game(port, token=None):
    env = environment(**({"TOKEN": token} if token else {}))
    return Program(GAME, f"ws://localhost:{plain_way(port)}/ws", env=env)


def heard(program, start, since=0, seconds=60):
    return program.wait_for(lambda line: line.startswith(start) and line, since, seconds)


def is_healthy():
    return wait_for("healthy", lambda: inspect("soulpanel")["State"]["Health"]["Status"] == "healthy")


def safe(name):
    """The limits of the container, as Docker has understood them."""
    is_healthy()
    whole = inspect("soulpanel")
    host = whole["HostConfig"]
    wanted = {
        "ReadonlyRootfs": True,
        "CapDrop": ["ALL"],
        "SecurityOpt": ["no-new-privileges:true"],
        "NanoCpus": 10**9,
        "Memory": 768 << 20,
        "MemorySwap": 768 << 20,
        "PidsLimit": 64,
        "Privileged": False,
    }
    found = {key: host[key] for key in wanted}
    check(f"{name}: read-only, without rights, with limits", found == wanted, found)
    check(f"{name}: not root", whole["Config"]["User"] == "65532:65532", whole["Config"]["User"])
    check(f"{name}: a log with a limit", host["LogConfig"]["Config"].get("max-size") == "1m", host["LogConfig"])
    check(f"{name}: comes back by itself", host["RestartPolicy"]["Name"] == "unless-stopped", host["RestartPolicy"])
    volumes = [one for one in whole["Mounts"] if one["RW"]]
    check(f"{name}: nothing to write to", not volumes, volumes)
    report("   ", run("docker", "stats", "--no-stream", "--format", "{{.Name}} {{.MemUsage}} {{.PIDs}} processes").strip())
    return host


def session(name, address, server, password=None):
    """Somebody opens the link, types the code and stays while the container starts again."""
    browser = Browser("chrome")
    try:
        link = heard(server, "link ").removeprefix("link ")
        heard(server, "here") or sys.exit(f"no room: {server.lines}")
        browser.order(open=f"{address}/1/#{link}")
        if password:
            check(f"{name}: the page asks for the password", browser.shows("needs a password"))
            browser.order(type="not this one", into="#password")
            browser.press("Go on")
            check(f"{name}: a wrong one", browser.shows("That is not the password"))
            browser.order(type=password, into="#password")
            browser.press("Go on")
        browser.shows("Type this in the game")
        code = re.search(r"yes (\d{6})", browser.text()).group(1)
        server.say(f"type {code}")
        check(f"{name}: the code lets the browser in", heard(server, "opened"), server.lines)
        since = len(server.lines)
        begin = time.monotonic()
        compose("restart", "soulpanel")
        took = time.monotonic() - begin
        check(f"{name}: both sides are told", heard(server, "gone 4009", since), server.lines[since:])
        back = heard(server, "opened", since)
        check(f"{name}: and come back without a new code", back, server.lines[since:])
        report("   ", f"restart: {took:.1f} s, back after {time.monotonic() - begin:.1f} s")
        bad = [one for one in browser.complaints if "Content Security Policy" in one or "TypeError" in one]
        check(f"{name}: no complaints of the browser", not bad, bad)
    except RuntimeError as error:
        check(f"{name}: {error}", False, server.lines[-5:])
    finally:
        end(browser.process, server.process)


def update(name):
    """A new version is published, and the one command of the guide takes it."""
    before = inspect("soulpanel")
    newer = f"FROM {IMAGE}:0\nLABEL newer=1\n"
    subprocess.run(["docker", "build", "-q", "-t", f"{IMAGE}:0", "-"], input=newer, text=True, check=True)
    run("docker", "push", "-q", f"{IMAGE}:0")
    run("docker", "image", "rm", f"{IMAGE}:0")
    compose("up", "-d", "--pull", "always")
    after = inspect("soulpanel")
    check(f"{name}: one command takes the new version", after["Config"]["Labels"].get("newer") == "1")
    same = [env for env in after["Config"]["Env"] if env not in before["Config"]["Env"]]
    check(f"{name}: with the same settings", not same, same)
    is_healthy()
    publish()


def publish():
    file = TARGET / "image/soulpanel.tar"
    for tag in ("0", "0.0.0"):
        run("skopeo", "copy", "--all", "--preserve-digests", "--dest-tls-verify=false", f"oci-archive:{file}", f"docker://{IMAGE}:{tag}", folder=ROOT)


def alone():
    """compose.yaml: nothing there yet. For the domain localhost Caddy makes its own certificate."""
    name = "compose.yaml"
    folder_with("compose.yaml", "")
    said = compose("up", "-d", may_fail=True)
    check(f"{name}: a missing domain says what to do", "Write DOMAIN=panel.example.org" in said, said)
    (FOLDER / ".env").write_text(f'DOMAIN=localhost\nIMAGE={IMAGE}:0\nIPV6=true\nSOULPANEL_OPERATOR="{OPERATOR}"\n')
    make_way(name)
    begin = time.monotonic()
    compose("up", "-d", "--pull", "always")
    wait_for("the website", lambda: get("https://localhost/healthz")[2] == "ok\n")
    report("   ", f"from the command to the website: {time.monotonic() - begin:.1f} s, with the download of Caddy")
    status, headers, _ = get("http://localhost/healthz")
    check(f"{name}: http leads to https", status == 200 and "max-age" in headers.get("Strict-Transport-Security", ""), (status, headers))
    _, _, page = get("https://localhost/1/privacy.html")
    check(f"{name}: the operator stands there, line by line", OPERATOR in page, page[:2000])
    ports = safe(name)["PortBindings"]
    check(f"{name}: only Caddy has ports", not ports, ports)
    network = inspect("soulpanel")["NetworkSettings"]["Networks"]["soulpanel_panel"]
    check(f"{name}: IPv6 if it is wanted", network["GlobalIPv6Address"], network)
    session(name, "https://localhost", game(443))
    authority = compose("exec", "caddy", "cat", "/data/caddy/pki/authorities/local/root.crt")
    update(name)
    again = compose("exec", "caddy", "cat", "/data/caddy/pki/authorities/local/root.crt")
    check(f"{name}: certificates stay", authority == again)
    check(f"{name}: next to nothing in the log", "error" not in logs() and "warning" not in logs(), logs())
    compose("down", "-v")


def past_cloudflare(name):
    """Somebody calls Caddy themselves, from an address that is not Cloudflare's, and names another."""
    own = run("hostname", "-I").split()[0]
    headers = ["-H", "CF-Connecting-IP: {0}", "-H", "X-Forwarded-For: {0}, {0}"]

    def found(forged):
        named = [one.format(forged) for one in headers]
        to = ["--resolve", f"localhost:8443:{own}", "https://localhost:8443/healthz"]
        return run("curl", "-sk", "-o", "/dev/null", "-w", "%{http_code}", *named, *to)

    check(f"{name}: past Cloudflare nobody is somebody who is blocked", (said := found("203.0.113.7")) == "200", said)
    (FOLDER / "orders/orders.txt").write_text(f"block {own}\n")
    compose("kill", "-s", "HUP", "soulpanel")
    wait_for("the orders", lambda: "1 in force" in logs())
    for forged in ("203.0.113.8", "127.0.0.1", "unknown", ""):
        check(f"{name}: past Cloudflare nobody is '{forged}'", (said := found(forged)) == "403", said)


def behind():
    """compose.behind-proxy.yaml with a password, behind Caddy. The service believes that this machine
    is Cloudflare."""
    name = "compose.behind-proxy.yaml"
    folder_with("compose.behind-proxy.yaml", "IMAGE=" + IMAGE + ":0\n")
    compose("up", "-d", "--pull", "always")
    wait_for("the website", lambda: "<title>SoulPanel" in get("http://127.0.0.1:8080/1/")[2])
    check(f"{name}: open to everybody without a password", get("http://127.0.0.1:8080/1/")[0] == 200)

    # Docker has made the folder, for the user root.
    run("sudo", "chown", "-R", str(os.getuid()), "orders")
    shutil.copy(ROOT / "deploy/orders.example.txt", FOLDER / "orders/orders.txt")
    env = f"""IMAGE={IMAGE}:0
SOULPANEL_OPERATOR="{OPERATOR}"
SOULPANEL_PASSWORD='{PASSWORD}'
SOULPANEL_TOKEN={",".join(TOKENS)}
SOULPANEL_TRUSTED_PROXIES=127.0.0.0/8, ::1
SOULPANEL_ORDERS=/orders/orders.txt
SOULPANEL_LOG_ADDRESSES=true
"""
    (FOLDER / ".env").write_text(env)
    compose("up", "-d", "--pull", "always")
    caddyfile = (ROOT / "deploy/Caddyfile.behind-cloudflare").read_text()
    caddyfile = "{\n\tadmin off\n}\n" + caddyfile.replace("panel.example.org", "localhost:8443")
    (FOLDER / "Caddyfile").write_text(caddyfile)
    run("docker", "run", "-d", "--name", "trial-caddy", "--network", "host", "-v", f"{FOLDER.resolve()}/Caddyfile:/etc/caddy/Caddyfile:ro", "caddy:2")
    try:
        wait_for("the website", lambda: get("https://localhost:8443/healthz")[2] == "ok\n")
        ports = safe(name)["PortBindings"]
        check(f"{name}: only for this machine", [one["HostIp"] for all in ports.values() for one in all] == ["127.0.0.1"], ports)
        networks = list(inspect("soulpanel")["NetworkSettings"]["Networks"])
        check(f"{name}: a network of its own", networks == ["soulpanel"], networks)

        status, headers, page = get("https://localhost:8443/1/")
        check(f"{name}: nobody sees the panel without the password", status == 401 and "needs a password" in page, (status, page[:500]))
        check(f"{name}: nobody on the way may change or keep it", headers["Cache-Control"] == "no-store, no-transform", headers["Cache-Control"])
        check(f"{name}: the page about privacy is there for all", get("https://localhost:8443/1/privacy.html")[0] == 200)

        stranger = game(8443)
        check(f"{name}: a game server without a token gets no room", not heard(stranger, "here", seconds=3), stranger.lines)
        end(stranger.process)
        session(name, "https://localhost:8443", game(8443, TOKENS[1]), PASSWORD)

        (FOLDER / "orders/orders.txt").write_text("block 203.0.113.7\nblock 2001:db8::/48\n")
        compose("kill", "-s", "HUP", "soulpanel")
        wait_for("the orders", lambda: "2 in force" in logs())
        for said, status in [
            ("203.0.113.7", 403),
            ("203.0.113.8", 200),
            ("2001:db8::7", 403),
            ("2001:db9::7", 200),
        ]:
            # The other header holds what the visitor has written, too.
            for forged in ("203.0.113.7", "203.0.113.8"):
                found = get("https://localhost:8443/healthz", CF_Connecting_IP=said, X_Forwarded_For=forged)[0]
                check(f"{name}: the visitor is {said}, not {forged}", found == status, found)
        past_cloudflare(name)

        update(name)
        check(f"{name}: the password is needed still", get("https://localhost:8443/1/")[0] == 401)
        said = logs() + run("docker", "logs", "trial-caddy")
        secrets = [one for one in (PASSWORD, PASSWORD.encode().hex(), *TOKENS) if one in said]
        check(f"{name}: no secret in a log", not secrets, secrets)
    finally:
        run("docker", "rm", "-f", "trial-caddy")
    compose("down", "-v")


def arm():
    """The image for ARM, on whatever this machine is."""
    run("docker", "run", "--rm", "--privileged", "tonistiigi/binfmt", "--install", "arm64", folder=ROOT)
    name = "trial-arm"
    run("docker", "run", "-d", "--platform", "linux/arm64", "--name", name, "--read-only", "--cap-drop", "ALL", f"{IMAGE}:0.0.0", folder=ROOT)
    try:
        time.sleep(3)
        run("docker", "exec", name, "/soulpanel-service", "--healthy", folder=ROOT)
        image = json.loads(run("docker", "inspect", name, folder=ROOT))[0]["Image"]
        kind = run("docker", "image", "inspect", "--format", "{{.Architecture}}", image, folder=ROOT)
        check("the image for ARM answers", "arm64" in kind, kind)
    finally:
        report("   ", run("docker", "logs", name, folder=ROOT).strip())
        run("docker", "rm", "-f", name, folder=ROOT)


if __name__ == "__main__":
    parts = {part.__name__: part for part in (alone, behind, arm)}
    if unknown := set(sys.argv[1:]) - set(parts):
        sys.exit(f"{unknown}: {__doc__}")
    FOLDER.mkdir(parents=True, exist_ok=True)
    run("docker", "run", "-d", "--rm", "--name", "trial-registry", "-p", "127.0.0.1:5000:5000", "registry:2")
    try:
        wait_for("the registry", lambda: get("http://localhost:5000/v2/")[0] == 200)
        publish()
        for name in sys.argv[1:] or parts:
            begin = time.monotonic()
            parts[name]()
            report("   ", f"{name}: {time.monotonic() - begin:.0f} s")
    finally:
        run("docker", "rm", "-f", "trial-registry")
    if failed:
        sys.exit(f"FAILED: {failed}")
    print("all well")
