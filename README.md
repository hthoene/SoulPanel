<p align="center">
  <img src="docs/assets/logo.svg" width="112" alt="SoulPanel logo">
</p>

<h1 align="center">SoulPanel</h1>

<p align="center">
  <b>Set up the plugins of a Soulshale server in the browser.</b><br>
  Type a command in the game, open the link, change limits, regions, flags or shops. A native plugin written in Rust, with its website.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/release-none%20yet-e2ac3f" alt="No release yet">
  <img src="https://img.shields.io/badge/Minecraft-26.4.1-62b47a" alt="Minecraft 26.4.1">
  <a href="https://github.com/hthoene/soulshale/releases"><img src="https://img.shields.io/badge/Soulshale-newer%20than%200.1.0--beta.40-e2ac3f" alt="Needs a Soulshale newer than 0.1.0-beta.40"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="License: Apache 2.0"></a>
  <a href="https://soulshale.org"><img src="https://img.shields.io/badge/website-soulshale.org-e2ac3f" alt="Website of Soulshale"></a>
  <a href="https://discord.soulshale.org"><img src="https://img.shields.io/badge/Discord-join-5865f2?logo=discord&logoColor=white" alt="Discord"></a>
</p>

<p align="center">
  <a href="#what-it-does">What it does</a> ·
  <a href="#good-to-know">Good to know</a> ·
  <a href="#try-it">Try it</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="#help">Help</a>
</p>

> [!WARNING]
> **Nothing here can be installed yet.** Plugin, service and website work together and can be built and tried from this repository. But there is no release and no public website so far.

> **Built with AI.** SoulPanel is developed with AI. A person decides what is built and what is released, and every change has to pass the automatic checks first.

## What it does

You want to raise the price of wheat in your shop. Instead of looking for the file, you type `/soulpanel shop`, open the link, change the number and save.

```text
/soulpanel shop
/soulpanel yes 482913      the code your browser shows
```

- **No open port, no password:** the game server connects to the website by itself, and a code in the game lets your browser in.
- **The website cannot read along:** what browser and game server say to each other is encrypted between the two.
- **The game server decides about every value,** by your permission plugin and by roles. What gives power over the server is asked about in the game.
- **Nothing is overwritten by accident:** if somebody else has changed the same value, you see both and choose.
- **Changes can be taken back,** and a log says who has changed what.
- **Others can help:** guests without an account of the game, and people who only propose what somebody else agrees to.
- **Any plugin can have pages,** in Rust or Java, without web code: [how](docs/for-developers.md).

## Good to know

| | |
|---|---|
| Server | A [Soulshale](https://github.com/hthoene/soulshale/releases) newer than 0.1.0-beta.40. The plugin is native; there is none for the sandbox, which has no way to the outside |
| Website | not public yet, so for now [your own](docs/hosting.md): one program or container, without a database |
| Plugins with pages | those that [offer some](docs/for-developers.md) |
| What is stored | by the website no contents and nothing on a disk: [exactly](docs/hosting.md#what-is-stored). On your game server a [log](docs/guide.md#the-log-and-taking-something-back) |
| Trust | whoever delivers the website could change it. If you do not accept that, host it yourself |

## Try it

**Only the website,** with a made-up game server. It needs [Node.js](https://nodejs.org) 24 or newer.

```sh
scripts/site.sh
```

Then open <http://localhost:5173/>. The strip at the top plays the game, and **Try situations** brings about what otherwise takes a second person or a broken server, such as a conflict or a lost connection.

**All of it,** on Linux, with Rust and Node.js:

```sh
scripts/image.sh                                      # or: npm run build in site/, cargo build -p soulpanel-service
PROFILE=trial scripts/package.sh --native             # dist/soulpanel.soul
PLUGIN=examples/shop PROFILE=trial scripts/package.sh --native  # dist/shop.soul, a plugin with pages
```

Put both packages into `plugins/` of a Soulshale server newer than 0.1.0-beta.40, and run the service as [described](docs/hosting.md#without-docker-on-ones-own-computer). Name its address as `site.address` in `plugins/soulpanel/config.toml`, then `/soulpanel reload` and `/soulpanel`.

## Your own website

The website and the service behind it are one small container. With a domain, on a machine with Docker, it is one file to download, two lines to fill in and `docker compose up -d`; the certificate comes by itself. It also runs behind a web server you have, and can ask for a password. There is no image to download before the first release, but you can build it: [how](docs/hosting.md).

## Documentation

| Page | What is in it |
|---|---|
| [Guide for operators](docs/guide.md) | Installing, opening, roles, guests, log, undo, and what to do if something does not work |
| [Running the service](docs/hosting.md) | A website of your own, from nothing to running; settings, blocking, what is stored |
| [Pages for your plugin](docs/for-developers.md) | Where authors of plugins begin |
| [Reference](docs/reference.md) | All commands, permissions and settings of the plugin |
| [Security](SECURITY.md) | How to report a hole |
| [Specification](docs/specification.md) | How everything behaves, with the reasons |
| [Architecture](docs/architecture.md), [Protocol](docs/protocol.md), [Messages](docs/messages.md) | How it is built, and what browser, service and game server send |
| [Changelog](CHANGELOG.md) | What each version brings |

## More for your server

| | Plugin | What it brings |
|---|---|---|
| <img src="https://raw.githubusercontent.com/hthoene/SoulEdit/main/docs/assets/logo.svg" width="32" alt=""> | [SoulEdit](https://github.com/hthoene/SoulEdit) | World editing: selections, brushes, schematics and undo |
| <img src="https://raw.githubusercontent.com/hthoene/SoulGuard/main/docs/assets/logo.svg" width="32" alt=""> | [SoulGuard](https://github.com/hthoene/SoulGuard) | Region protection: who may build, use and fight where |
| <img src="https://raw.githubusercontent.com/hthoene/SoulPlots/main/docs/assets/logo.svg" width="32" alt=""> | [SoulPlots](https://github.com/hthoene/SoulPlots) | Plots: worlds in which every player gets a place of their own |
| <img src="https://raw.githubusercontent.com/hthoene/SoulMCP/main/docs/assets/logo.svg" width="32" alt=""> | [SoulMCP](https://github.com/hthoene/SoulMCP) | AI agents that look after a server, on your terms |

## Help

- [Report a problem](https://github.com/hthoene/SoulPanel/issues) or tell us what is missing. Holes in the security [go another way](SECURITY.md)
- [Discord](https://discord.soulshale.org): questions and news about Soulshale and its plugins

## For developers

```sh
scripts/quick-check.sh        # what a change can affect, before every push
scripts/image.sh              # the service with the website in it, as program and container image
scripts/trial_docker.py       # the Compose files with a real Docker; the workflow "Docker" runs it
scripts/trial.py              # a session with a real server, a player and a browser (BROWSER=firefox or webkit)
scripts/trial_people.py       # several people with different roles at the same time, and through the website
scripts/trial_order.py        # objects moved by hand and sorted, areas of regions, compared with the disk
scripts/trial_shops.py        # plugins with pages as WASM and in Java (JAVA_HOME: a JDK 25)
scripts/safety.py             # strangers with the link, forbidden requests, a full disk, a killed server, proxies
```

The checks need Rust, Node.js and, to let a real browser talk to the game server's side, Chromium. The rules are in the [conventions](docs/CONVENTIONS.md).

## Licence

[Apache License 2.0](LICENSE). SoulPanel is not affiliated with Mojang or Microsoft.
