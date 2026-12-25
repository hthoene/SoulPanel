# SoulPanel

**Set up the plugins of a Soulshale server in the browser.** Type a command in the game, open the link, change limits, regions, flags or shops. The game server opens no port and decides about every value.

> [!WARNING]
> **Nothing here can be installed yet.** There is a specification, an architecture, the protocol between browser and game server, the service between them, and the website, which can be tried with a made-up game server. The plugin only loads.

## Try the website

It needs [Node.js](https://nodejs.org) 22.18 or newer.

```sh
scripts/site.sh
```

Then open <http://localhost:5173/>. The strip at the top plays the game, and **Try situations** brings about what otherwise takes a second person or a broken server, such as a conflict or a lost connection.

## Documents

- [Specification](docs/specification.md): what SoulPanel does and how it behaves
- [Architecture](docs/architecture.md): how it is built, with the reasons
- [Protocol](docs/protocol.md): what browser, service and game server send, what the service can see, and the limits
- [Messages](docs/messages.md): what the website asks and what the game server answers
- [Running the service](docs/hosting.md): one's own instance, settings, what is stored
- [Security](SECURITY.md): how to report a hole
- [Conventions](docs/CONVENTIONS.md): how code and texts are written here

`scripts/quick-check.sh` checks before a push what a change can affect. It needs Rust, Node.js and, to let a real browser talk to the game server's side, Chromium. `scripts/image.sh` builds the service with the website in it.

## Licence

[Apache 2.0](LICENSE)
