<!-- Written from the code by a test, see its end for how. Do not edit. -->

# Reference

Every command, permission and setting of SoulPanel. How they work together is in the
[specification](specification.md).

`<name>` has to be typed, `[name]` can be left out. Switches such as `-p` can stand anywhere.

## Commands

### `/soulpanel allow [number]`

Agrees to a change from the browser that gives power over the server.

- `number` – a whole number from 1 to 4294967295
- Permission: `soulpanel.use`

### `/soulpanel end [which]`

Ends your session at once, or one by its number, by the name of its player, or all.

- `which` – a text; put it in quotes if it contains spaces
- Permission: `soulpanel.use`

### `/soulpanel guest open <name>`

Makes a new link for somebody you have invited. The one before is worth nothing any more.

- `name` – the name of a guest
- Permission: `soulpanel.invite`

### `/soulpanel guest remove <name>`

Takes an invitation back and ends the session of the guest at once.

- `name` – the name of a guest
- Permission: `soulpanel.invite`

### `/soulpanel guests`

Lists the people without an account of the game who are invited: your own, or all of them with the right for it.

- Permission: `soulpanel.invite`

### `/soulpanel invite <name> <role> [time]`

Makes a link for somebody without an account of the game, with a role from roles.toml, such as for 3d. They never may more than you.

- `name` – a text; put it in quotes if it contains spaces
- `role` – a role from roles.toml
- `time` – a time such as 90m, 12h or 3d
- Permission: `soulpanel.invite`

### `/soulpanel log [who] [-p <page>]`

Shows what has happened in the browser, of everybody or of one player or plugin.

- `who` – a text; put it in quotes if it contains spaces
- `-p` – Another page (a whole number from 1 to 100000)
- Permission: `soulpanel.log`

### `/soulpanel no [code]`

Refuses the browser that waits, and ends the link it came with.

- `code` – a text; put it in quotes if it contains spaces
- Permission: `soulpanel.use`

### `/soulpanel <plugin> [page]`

Opens the panel for one plugin only, or for one page of it. Such a session reaches nothing else.

- `plugin` – a plugin with pages
- `page` – a text; put it in quotes if it contains spaces
- Permission: `soulpanel.use`

### `/soulpanel open`

Opens the settings of your plugins in the browser.

- Permission: `soulpanel.use`

### `/soulpanel proposals`

Lists the changes that wait for somebody's decision: your own proposals, and those you may decide about.

- Permission: `soulpanel.use`

### `/soulpanel refuse [number]`

Refuses a change from the browser that gives power over the server.

- `number` – a whole number from 1 to 4294967295
- Permission: `soulpanel.use`

### `/soulpanel reload`

Reads the settings, roles and texts again.

- Permission: `soulpanel.reload`

### `/soulpanel roles [name]`

Lists the roles there are and what they allow, or one of them.

- `name` – a text; put it in quotes if it contains spaces
- Permission: `soulpanel.roles`

### `/soulpanel sessions`

Lists the open sessions with their browsers: your own, or all of them with the right for it.

- Permission: `soulpanel.use`

### `/soulpanel start`

Lets people open the panel again after a stop. Only on the console.

- Permission: `soulpanel.stop`

### `/soulpanel status`

Shows where the website is, which plugins have pages, and how many sessions are open.

- Permission: `soulpanel.reload`

### `/soulpanel stop`

Emergency stop: ends all sessions and lets nobody open the panel, also after a restart.

- Permission: `soulpanel.stop`

### `/soulpanel test <person> <right>`

Shows who decides about a right of a player in the game, such as edit.shop.prices.

- `person` – the name of a player in the game
- `right` – a verb and a place, such as edit.shop.prices
- Permission: `soulpanel.roles`

### `/soulpanel undo <number>`

Takes a change back that was made in the browser, by its number in the log.

- `number` – a whole number from 1 to 4294967295
- Permission: `soulpanel.undo`

### `/soulpanel yes <code>`

Lets the browser in that shows this code.

- `code` – a text; put it in quotes if it contains spaces
- Permission: `soulpanel.use`

## Permissions

Operators have all of them, nobody else has any. A plugin for permissions can deny an operator each
page and each value: `soulpanel.edit.shop.prices` stands for everything on that page. Others get
single rights, or a role from `roles.toml` through `soulpanel.role.<name>`, and need `soulpanel.use`
besides. A role counts only if the permission plugin denies nothing of the way.

| Permission | Default | Allows |
|---|---|---|
| `soulpanel.edit.<plugin>.<page>.<value>` | operators | Changing values. |
| `soulpanel.invite` | operators | `/soulpanel guest open`, `/soulpanel guest remove`, `/soulpanel guests`, `/soulpanel invite` |
| `soulpanel.log` | operators | `/soulpanel log` |
| `soulpanel.make.<plugin>.<page>` | operators | Making something new on a page, such as a region. |
| `soulpanel.power.<plugin>.<page>.<value>` | operators | Changing what gives power over the server, besides `soulpanel.edit`. |
| `soulpanel.private.<plugin>.<page>.<value>` | operators | Seeing what tells something about people, besides `soulpanel.see`. |
| `soulpanel.reload` | operators | `/soulpanel reload`, `/soulpanel status` |
| `soulpanel.remove.<plugin>.<page>` | operators | Removing it. |
| `soulpanel.role.<name>` | operators | The role with this name in `roles.toml`. Operators have `admin`, no others by themselves. |
| `soulpanel.roles` | operators | `/soulpanel roles`, `/soulpanel test` |
| `soulpanel.see.<plugin>.<page>.<value>` | operators | Seeing a plugin, a page, or one value of it. |
| `soulpanel.sessions.others` | operators | Seeing and ending the sessions of others. |
| `soulpanel.stop` | operators | `/soulpanel start`, `/soulpanel stop` |
| `soulpanel.undo` | operators | `/soulpanel undo` |
| `soulpanel.use` | operators | `/soulpanel allow`, `/soulpanel end`, `/soulpanel no`, `/soulpanel`, `/soulpanel open`, `/soulpanel proposals`, `/soulpanel refuse`, `/soulpanel sessions`, `/soulpanel yes` |

## Settings

They are in `plugins/soulpanel/config.toml`; `/soulpanel reload` reads them again. A session that is
open ends if the website, the rights or the plugins are others then. Roles are in `roles.toml` beside
it, which explains itself; what somebody loses there they lose at once, what is new counts with their
next link. `guests.toml` holds who is invited; the commands write it.

### `[site]`

Where the website is. The game server connects to it by itself, so no port has to be open.

| Setting | Default | What it does |
|---|---|---|
| `address` | `"https://editor.soulshale.org"` | The address of the website and the service behind it. It passes on what browser and game server say to each other and cannot read it. editor.soulshale.org is run by the people of Soulshale. For your own, such as "https://panel.example.org", see https://github.com/hthoene/SoulPanel/blob/main/docs/hosting.md |
| `token` | `""` | What the website wants to see from game servers if it is not open to everybody. Whoever runs it gives it to you. It stands only here and is shown nowhere. |
| `enabled` | `true` | Whether SoulPanel may connect to it at all. |
| `certificates` | `""` | A file with certificates to trust besides those of the system, for a website with a certificate of your own. |

### `[links]`

The links people get in the game.

| Setting | Default | What it does |
|---|---|---|
| `valid-minutes` | `10` | Minutes a link can be used. |

### `[sessions]`

Open pages.

| Setting | Default | What it does |
|---|---|---|
| `most` | `8` | Sessions at the same time, of everybody together. Guests have a limit of their own. |
| `per-person` | `2` | Sessions one person has at the same time, such as one at the computer and one on the phone. |
| `idle-minutes` | `30` | Minutes without a click until a session ends. |
| `most-hours` | `8` | Hours after which a session ends in any case. |
| `after-leaving-minutes` | `30` | Minutes a session goes on after its player has left the game. Meanwhile pages can be read, but nothing can be changed, since nobody can say what the player may do then. 0: it ends when they leave. |
| `look-seconds` | `10` | Seconds after which the pages somebody has open are read again, for plugins that do not tell of their changes. 0: never. |
| `survive-restart` | `true` | Whether open pages go on after a restart of the server. What is needed for that is in sessions.json; nobody else should be able to read it. |

### `[rights]`

Who may do what.

| Setting | Default | What it does |
|---|---|---|
| `operators` | `"admin"` | What operators may do: "admin" for everything their permission plugin does not deny, or "none". |
| `operator-level` | `4` | From which level on somebody counts as an operator here. /op gives level 4. |

### `[guests]`

People without an account of the game, whom somebody invites with a role of roles.toml. They never may more than whoever has invited them.

| Setting | Default | What it does |
|---|---|---|
| `enabled` | `true` | Whether anybody can be invited. |
| `most` | `20` | Invitations at the same time. |
| `valid-days` | `7` | Days an invitation counts at most, and without a time. |
| `wait-hours` | `24` | Hours the server waits for a guest after an invitation. While it does, it is connected to the website. Afterwards /soulpanel guest open makes a new link. |

### `[confirm]`

The question in the game before something is changed that gives power over the server.

| Setting | Default | What it does |
|---|---|---|
| `power` | `"self"` | Who is asked: "self" for whoever wants the change, "other" for somebody else in the game who may do the same, "console" for the console alone. For a guest "self" is whoever has invited them, or somebody with the rights to approve and to do it. With "other", and nobody there, the change waits as a proposal. The console itself is always asked itself. |
| `valid-minutes` | `5` | Minutes until a question without an answer means no. |

### `[marks]`

Makes values of plugins stricter than they are marked by their authors. A pattern is \<plugin>.\<page>.\<value>, with \* at its end for everything that begins like it: ["shop.settings.\*"].

| Setting | Default | What it does |
|---|---|---|
| `power` | `[]` | Give power: each change is asked about in the game. |
| `locked` | `[]` | Cannot be changed in the browser. |

### `[plugins]`

The plugins with pages.

| Setting | Default | What it does |
|---|---|---|
| `off` | `[]` | Ids of plugins whose pages are not offered. |

### `[limits]`

How much a browser may ask for.

| Setting | Default | What it does |
|---|---|---|
| `saves-a-minute` | `30` | Saves a minute. |

### `[files]`

Files somebody brings into a plugin or takes out of one in the browser. SoulPanel hands them on piece by piece and keeps none.

| Setting | Default | What it does |
|---|---|---|
| `enabled` | `true` | Whether that is possible at all. |
| `most-mb` | `32` | Megabytes of one file. A plugin can allow less for its own. |
| `per-day-mb` | `500` | Megabytes of all files of everybody in 24 hours. |

### `[proposals]`

Changes of people who may only propose them, or which nobody could agree to in time. They are in proposals/ until somebody decides.

| Setting | Default | What it does |
|---|---|---|
| `most` | `100` | Proposals at the same time, 20 of one person and their guests at most. |
| `keep-days` | `30` | Days one is kept. |
| `own` | `false` | Whether somebody who may do both can agree to what they have proposed themselves. |

### `[log]`

What is changed in the browser is written into log/\<day>.jsonl.

| Setting | Default | What it does |
|---|---|---|
| `days` | `90` | Days it is kept. |
| `size-mb` | `50` | Megabytes all of it takes at most. The oldest day goes first. |
| `values` | `true` | Whether it has the old and new values, or only the names of what was changed. |
| `also-console` | `false` | Whether each line is written on the console as well. |

### `[undo]`

Taking changes back with /soulpanel undo, or in the browser. The old values are in undo.jsonl.

| Setting | Default | What it does |
|---|---|---|
| `keep-days` | `14` | Days a change can be taken back. 0: never, and nothing is kept for it. |

### `[messages]`

| Setting | Default | What it does |
|---|---|---|
| `prefix` | `"SoulPanel"` | The name in front of messages to players; its colours are in the section "colors". Or a whole beginning with colours of its own, such as "\<gold>Name\</gold> \<gray>:". "": none. |
| `default-language` | `"en_us"` | What players read whose own language has no texts, as its file is called: "de". |
| `saves` | `true` | Whether the game says in one line what was saved in the browser. |

### `[colors]`

The colours of messages. Each is black, dark_blue, dark_green, dark_aqua, dark_red, dark_purple, gold, gray, dark_gray, blue, green, aqua, red, light_purple, yellow, white, any other as "#ffaa00", or "none" for the colour of the text around it. With " bold" behind it the text is bold.

| Setting | Default | What it does |
|---|---|---|
| `text` | `"gray"` | Texts. |
| `hint` | `"gray"` | Hints, and the way out behind a refusal. |
| `value` | `"white"` | Values in texts: numbers, names, places. |
| `heading` | `"white"` | Titles of lists. |
| `name` | `"#e6b04a"` | The name in front of messages, and entries of lists that can be clicked. |
| `command` | `"#e6b04a"` | Commands and words to type or click. |
| `separator` | `"dark_gray"` | What separates parts: the sign behind the name, dots, arrows beside pages. |
| `error` | `"red"` | Refusals and mistakes. The faulty word is underlined as well. |

---

Written with `UPDATE_REFERENCE=1 cargo test --package=soulpanel reference`.
