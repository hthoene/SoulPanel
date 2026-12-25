# SoulPanel

**Set up the plugins of a Soulshale server in the browser.** Type a command in the game, open the link, change limits, regions, flags or shops. The game server opens no port and decides about every value.

> [!WARNING]
> **Nothing here can be installed yet.** There is a specification, an architecture and a clickable draft of the website with made-up data. The draft talks to no server.

## Try the draft

It needs [Node.js](https://nodejs.org) 22.18 or newer.

```sh
scripts/site.sh
```

Then open <http://localhost:5173/>. The strip at the top belongs to the draft: it plays the game, and **Try situations** brings about what otherwise takes a second person or a broken server, such as a conflict or a lost connection.

## Documents

- [Specification](docs/specification.md): what SoulPanel does and how it behaves
- [Architecture](docs/architecture.md): how it is built, with the reasons
- [Conventions](docs/CONVENTIONS.md): how code and texts are written here

`scripts/quick-check.sh` checks everything before a push.

## Licence

[Apache 2.0](LICENSE)
