# Pages for your plugin

SoulPanel draws pages that plugins describe. Your plugin says which values it has, what each may be, and changes them when it is asked to. It contains no web code, does not depend on SoulPanel, and runs the same without it.

**The agreement is in SoulKit: [Pages for a panel](https://github.com/hthoene/SoulKit/blob/main/docs/panel.md).** This page only says where to begin. It is version 1.0, and from now on there are only additions. SoulPanel reads every 1.x and the 0.2 from before, so your pages stay. Who also wants them in SoulPanel 0.1.0, which knows only 0.2, offers both versions; the page says how.

## Choose your way

| Your plugin | Begin with |
|---|---|
| in Rust, with settings by SoulKit's `settings!` | [In Rust](https://github.com/hthoene/SoulKit/blob/main/docs/panel.md#in-rust): a page with settings is one line, a table one trait. [`examples/warps`](https://github.com/hthoene/SoulKit/blob/main/examples/warps/src/panel.rs) is a whole one |
| in Java | [In Java](https://github.com/hthoene/SoulKit/blob/main/docs/panel.md#in-java): a whole plugin without a library. [`examples/shop-wasm/java`](../examples/shop-wasm/java) is a larger one |
| in Rust as WASM | [`examples/shop-wasm`](../examples/shop-wasm): the same agreement from the sandbox |
| in Rust, with much of its own | [`examples/shop`](../examples/shop): settings, tables, buttons, files and work in the background |

## See your page

1. Build the plugin and SoulPanel and start the service, as in [Developing SoulPanel](../README.md#developing-soulpanel).
2. `/soulpanel <your plugin>` opens only your pages. If they are missing, the log of the server says what is wrong with their description.
3. `scripts/site.sh` shows every building block in all its states, without a server: open `catalog.html` there. It has more kinds of blocks than the agreement. Those marked with a † in [Messages](messages.md#3-a-page), such as a chart, are the website's own and can change with it: name an `else` with one of them, or a `path` and a `shape`.

## Before you publish it

- **Mark what gives power.** A value that runs commands of the console or gives rights gets the mark `power`; SoulPanel then asks in the game. What has no mark counts as `power`. A button that never does anything without asking by itself first says `asks: true`, and then people are asked once instead of twice. Secrets get `secret` and are never shown.
- **Say “saved” only when it is on the disk.** Somebody relies on it after a crash.
- **Check every value yourself.** The page checks for comfort; what reaches your plugin can come from anywhere.
- **Tell of changes** made by command or by hand, with the event `<plugin>:panel-changed`, so that open pages show them at once.

What the page asks and the game server answers is in [Messages](messages.md), and why a page has no web code of its own in the [specification](specification.md#13-views-a-plugin-brings-itself).
