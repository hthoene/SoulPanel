# Changelog

Versions follow [SemVer](https://semver.org); below 1.0 a breaking change raises the middle number.

## Unreleased

- **Needs the version of Soulshale after 0.1.0-beta.40.** On beta.40 this version does not start.
- Whoever is not in the game reads that changes are only possible there, in German as well, and that a right is missing where the permission plugin denies it. What it denies meanwhile disappears from the page at once.
- The protocol between browser and game server, in Rust and TypeScript ([docs/protocol.md](docs/protocol.md)). Later versions can add to it without breaking it.
- The website: opens with a link and a code, draws the pages of plugins from their descriptions, collects changes and saves them together, shows conflicts and refusals, and loses nothing that was typed ([docs/messages.md](docs/messages.md)). `scripts/site.sh` shows it with a made-up game server.
- Pages can hold many more kinds of values: ranges, durations, dates, colours, texts with the colours of the game and what they will look like, code, positions, lists, records, tables of values, conditions, and values that come from above. They can show numbers that live, charts, lists of what happened, trees and cards, and have buttons, forms in steps and work that goes on in the background. The demo shows each building block in all its states (`catalog.html`).
- The website shows proposals and lets somebody decide about each change of them, the whole log with a way to take changes back, and open sessions and guests. Whoever may only propose sees that on the page and says why.
- Tables can be edited in their rows, also several objects at once, narrowed by numbers and by proposed values, and new objects are made from them.
- The plugin: `/soulpanel` opens the pages of all plugins that offer some, for operators and one at a time. Rights are checked anew at every change, what gives power over the server is asked about in the game, and saves over several plugins end known even if the server is killed meanwhile ([docs/reference.md](docs/reference.md)). `examples/shop` is a plugin with pages.
- The service between browser and game server, with the website in it: one program or container, limits, orders for the operator, examples for Caddy and nginx ([docs/hosting.md](docs/hosting.md)).
- One's own website with Docker in a few minutes: `deploy/compose.yaml` brings Caddy and the certificate along, `deploy/compose.behind-proxy.yaml` is for a web server that runs already, and everything of one's own stands in `.env`. The image is there for x86-64 and ARM, and says by itself whether it works (`--healthy`).
- The website can be closed: with `SOULPANEL_PASSWORD` browsers have to know a password, with `SOULPANEL_TOKEN` game servers show a token, `site.token` in the settings of the plugin. Wrong attempts are limited for each address.
- **German:** players whose game is set to German read SoulPanel in German. The new setting `messages.default-language` says what players read whose own language has no texts. [How to add a language](https://github.com/hthoene/SoulKit/blob/main/docs/translating.md)
- What the plugin says on the page, such as refusals, results and the log, is in the language of the page. Lines of the log from before stay English.
- Plugins are asked for their pages in the language the website is in, and again when somebody chooses another one; what was typed stays. Whoever knows only English goes on as before (ability `language-1`, [docs/messages.md](docs/messages.md)).
- A change made in the game shows on an open page at once for plugins in WebAssembly and in Java as well, instead of up to `look-seconds` later.
- What a save has become is said and logged only as far as it is on the disk, also after a crash, a full disk or a file changed by hand. `scripts/safety.py` tries this and the ways around the rights.
- Rights for others than operators: roles in `roles.toml`, also limited to some objects, and single rights of a permission plugin. `/soulpanel roles` lists them and `/soulpanel test` says who decides about a right. A session never gains a right while it is open and loses one at once.
- Several sessions at the same time, for one person and for several, which go on after a restart of the game server.
- Guests: `/soulpanel invite` lets somebody without an account of the game in, with a role, for a time, and never with more than the inviter may at that moment.
- Proposals: who may only propose a change leaves it to somebody else, who agrees to all of it or to parts and sees what is there now. `/soulpanel proposals` lists them.
- `confirm.power` lets somebody else, or the console, agree to what gives power over the server. For guests also those with the right to approve are asked.
- A button that gives power over the server and whose plugin always asks by itself (`asks` in its description) is asked about once, with what was typed and the words of the plugin in one question.
- `/soulpanel undo` takes a change back by its number in the log, unless somebody was there since. The log also has sessions, questions, invitations, proposals and refusals.
- Files: a page can take files and give some, such as a list as CSV. They travel in pieces, go on after a lost connection, and change nothing before somebody has seen what the plugin makes of them. Each piece needs the right `import`; the section `files` has the limits. On the website a file can be paused, given up and goes on by itself; what is taken out is saved only once all of it is there and right.
- All settings of any plugin with pages as one text without secrets, and such a text compared with what another server has, to be saved like any other change. The page “Settings as a file” does both.
- Whoever decides about a proposal is told the names of the people in it, and rows with people bring their names.
- A button for several objects chosen in a table: pressed once, with rights and versions checked for each, and an answer for each. Values that follow from others can be shown with what is typed and not saved yet, unless that gives power or is secret. The website asks before such a button is pressed, says of each object what became of it and keeps the others selected; it marks what is not saved yet, and gives each field the room its plugin asks for.
- What a plugin wants to be agreed to is asked about once in the game and not a second time while it is saved, unless it wants something else by then.
- The website offers "Stop" only for work its plugin can stop, and otherwise says that it cannot be stopped. A page whose values are closed to somebody says only that, if they may still press buttons there.
- Buttons: what a plugin offers to be done on a page, with its own right, and asked about in the game if it gives power. Work that takes longer goes on after the browser is closed, says how far it is, and can be stopped if its plugin can do that.
- The service also limits what a whole /48 of IPv6 gets, by default four times what one address does (`SOULPANEL_NETWORK_TIMES`).
- Proposals of guests count for whoever has invited them: 20 of one person at most.
- A session ends when its person is out of the game and could not come back, because of a ban or the whitelist.
- The website stands up to hostile plugins, players and servers: a value that cannot be drawn stops one block and not the page, whoever decides about a change sees all of the value, addresses are shown as they are, and nothing is called done, saved or ended that the server has not said.
- The website speaks German as well: in a browser set to German, or chosen under "Language" in the menu of the session.
- The website has a page about privacy in English and German: what the service stores and for how long, and who runs it, which `SOULPANEL_OPERATOR` names.
- Guides for operators ([docs/guide.md](docs/guide.md)), for a service of one's own ([docs/hosting.md](docs/hosting.md)) and for authors of plugins ([docs/for-developers.md](docs/for-developers.md)).
