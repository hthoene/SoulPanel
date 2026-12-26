# SoulPanel

**Set up the plugins of a Soulshale server in the browser.** Type a command in the game, open the link, change limits, regions, flags or shops. The game server opens no port and decides about every value.

> [!WARNING]
> **Nothing here can be installed yet.** The parts work together: plugin, service and website can be built and tried from this repository. But there is no release and no public website so far.

## Try the website

It needs [Node.js](https://nodejs.org) 24 or newer.

```sh
scripts/site.sh
```

Then open <http://localhost:5173/>. The strip at the top plays the game, and **Try situations** brings about what otherwise takes a second person or a broken server, such as a conflict or a lost connection.

## Try all of it

On Linux, with Rust and Node.js:

```sh
scripts/image.sh                                      # or: npm run build in site/, cargo build -p soulpanel-service
PROFILE=trial scripts/package.sh --native             # dist/soulpanel.soul
PLUGIN=examples/shop PROFILE=trial scripts/package.sh --native  # dist/shop.soul, a plugin with pages
```

Put both packages into `plugins/` of a Soulshale server and run the service as [described](docs/hosting.md#without-docker-on-ones-own-computer). Name its address as `site.address` in `plugins/soulpanel/config.toml`, then `/soulpanel reload` and `/soulpanel`.

`scripts/trial.py` does all this by itself and goes through a session with a real server, a player and a browser. `scripts/safety.py` tries whether it is safe: strangers with the link, forbidden requests, a full disk, a killed server, three browsers behind Caddy and nginx. `scripts/trial_people.py` has several people with different roles at the same time. `scripts/trial_order.py` moves objects of a table by hand, sorts them and changes the areas of regions, and compares the page with the disk.

## Documents

- [Specification](docs/specification.md): what SoulPanel does and how it behaves
- [Architecture](docs/architecture.md): how it is built, with the reasons
- [Protocol](docs/protocol.md): what browser, service and game server send, what the service can see, and the limits
- [Messages](docs/messages.md): what the website asks and what the game server answers
- [Reference](docs/reference.md): commands, permissions and settings of the plugin
- [Running the service](docs/hosting.md): one's own instance, settings, what is stored
- [Security](SECURITY.md): how to report a hole
- [Conventions](docs/CONVENTIONS.md): how code and texts are written here

`scripts/quick-check.sh` checks before a push what a change can affect. It needs Rust, Node.js and, to let a real browser talk to the game server's side, Chromium. `scripts/image.sh` builds the service with the website in it.

## Licence

[Apache 2.0](LICENSE)
