# Changelog

Versions follow [SemVer](https://semver.org); below 1.0 a breaking change raises the middle number.

## 0.2.1

- **Fixed: a name or word that stands in a line with "Add" and was not added yet is no longer lost** when the page is left, saved or loaded anew. It counts as an unsaved change: the bar names it, the summary before saving leads to it, and nothing is made of it until you add or clear it.
- **Fixed:** the window can no longer be scrolled a little beyond its end while something in the menu has unsaved changes.
- **Fixed:** the page of a plugin no longer appears up to 0.3 s late after loading it anew. That happened each time when another plugin was slow to answer, and now and then without one.
- **Fixed:** the log, the sessions, the proposals and the settings as a file appear about 0.2 s sooner when they are opened for the first time.
- **Fixed:** a page with lists, tables of values or other larger controls no longer jumps while it is loaded for the first time.
- **The Docker image proves where it comes from:** it carries a build attestation of GitHub, which [one command checks](docs/hosting.md#what-the-operator-can-do-while-it-runs).

## 0.2.0 (2027-01-01)

- **Needs Soulshale 0.1.0-beta.42 or newer.**
- **Plugins keep their pages when the interface for them becomes 1.0:** SoulPanel reads version 0.2 and every 1.x. Until now a plugin on any other version than 0.2 had no pages. One on a version SoulPanel cannot read is named with that reason, as before.
- **A password or key that counts only after a restart is shown as it is:** the field says whether one is set, that the change waits for the restart and what is in force until then. Until now it said "Not set" after a new one was saved, and went on offering "Remove" after one was removed. It also stands in the list of what waits for a restart.
- **Fixed:** the overview lists a setting that waits for a restart also right after somebody has changed it in the file, and no longer only after the next save or reload of the page.
- **Fixed:** a secret that is a table, such as `host-keys` of SoulGuard, can be replaced in the browser. Until now the page said it needed a newer website. What is stored is never shown, and the page says that saving replaces all of it, or removes it if nothing new was added.
- **Fixed:** pressing Enter twice in the summary before saving no longer undoes a change that has a mistake in it, and "Go to it" leads to the entry with the mistake instead of the first one.
- **Fixed:** the page with the code no longer jumps when the typeface arrives after it. The pages before a session now use the font of the system.
- A setting that is locked shows the reason its plugin gives, no longer followed by a sentence of SoulPanel that could contradict it.
- **Fixed: a plugin that answers too late once comes back by itself.** Until now it was missing in the menu and the overview until the page was loaded anew, and its page stayed on "could not be loaded" until "Try again". Now the page says that the plugin does not answer yet, asks again by itself, and opens as soon as the answer is there. What was typed stays.
- **For authors: the interface for plugins is version 1.0** and no longer a draft: from now on there are only additions. Messages of real plugins are kept, and every version of SoulPanel has to read them.
- For authors: [Messages](docs/messages.md) marks which kinds of blocks are in the agreement and which are the website's own.

## 0.1.0 (2026-12-28)

The first version: the plugins of a server are set up in the browser, for Soulshale 0.1.0-beta.41 or newer. [Installation and first steps](README.md), [guide for operators](docs/guide.md), [reference](docs/reference.md), [a website of your own](docs/hosting.md), [pages for your plugin](docs/for-developers.md).

- **Very untested.** It changes the settings and contents of your plugins: try it on a copy of your server first.
- **Nothing to set up:** the website is [editor.soulshale.org](https://editor.soulshale.org), run by the people of Soulshale. The game server connects to it only while somebody uses the panel. `site.address` names another one.
- **The interface for plugins is a draft before 1.0.** It can still change, and plugins with pages may then need an update.
- **Native only.** Plugins in the sandbox have no way to the outside, so there is no `soulpanel.wasm`.

### Opening it

- `/soulpanel` gives a link, and a code typed in the game lets the browser in. No port is opened and there is no account. `/soulpanel shop` opens one plugin alone.
- What browser and game server say to each other is encrypted between the two; the website passes it on and cannot read it.
- Each session has a key of its own in the browser, so game servers cannot tell by it that they have the same browser before them. What you typed and did not save still comes back with your next link.
- Several sessions at the same time, for one person and for several. They go on after a restart of the game server, a lost connection and an update of the website, with what was typed.
- A session ends when it is not used, when its person has left the game for long, is banned or no longer on the whitelist, and at once with `/soulpanel end`. `/soulpanel stop` ends everything.

### Changing something

- Changes are collected and saved together, over several plugins at once. The page says of each value whether it is on the disk, refused, or changed by somebody else meanwhile; then you see both and choose. That also holds after a crash or with a full disk.
- Fields for numbers, durations, dates, colours, texts with the colours of the game, items, positions, lists, conditions and more; tables with search, filters, several objects at once and an order by hand; maps of areas, charts, trees, and buttons with work that goes on after the browser is closed.
- Files: lists come in and go out, such as CSV, and nothing changes before you have seen what the plugin makes of them.
- All settings of a plugin as one text without secrets, to compare them with those of another server and take them over.
- `/soulpanel undo` takes a change back by its number in the log, unless somebody has changed the same since. `/soulpanel log` and the page say who has changed what.

### Who may do what

- Operators may do everything. Others get roles from `roles.toml`, also limited to some objects, or single rights of a permission plugin. `/soulpanel test` says who decides about a right. Rights are checked anew at every change, and one that is lost counts at once.
- What gives power over the server, such as a command of the console, is asked about in the game, once and with the new value. `confirm.power` lets somebody else agree.
- Guests: `/soulpanel invite` lets somebody without an account of the game in, with a role, for a time, and never with more than the inviter may.
- Proposals: who may only propose a change leaves it to somebody else, who agrees to all of it or to parts.

### A website of your own

- One program or container, `ghcr.io/hthoene/soulpanel` for x86-64 and ARM, without a database. `deploy/compose.yaml` brings Caddy and the certificate along, `deploy/compose.behind-proxy.yaml` is for a web server that runs already.
- It can be closed with a password for browsers and a token for game servers, `site.token` in the settings of the plugin. Wrong attempts are limited.
- Limits for each address, room and altogether, orders for its operator, and a page about privacy that names what is stored, for how long, and who runs it.

### For other plugins

- Pages are described by the plugin, in Rust or Java, without web code: [how](docs/for-developers.md). `scripts/site.sh` shows every building block with a made-up game server. SoulEdit, SoulGuard, SoulPlots and SoulWorlds have pages.
- They are asked in the language of the browser, and answer in it if they have it. SoulPanel itself comes in English; a file `<language>.json` in `plugins/soulpanel/lang/` adds another language to what it says in the game.
