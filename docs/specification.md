# SoulPanel: behaviour specification

SoulPanel is a native Soulshale plugin with a website. An operator types a command in the game, opens a link, and changes settings and contents of the installed plugins in the browser: limits, regions, flags, plots, worlds, or whatever another plugin offers. The game server opens no port. Files and commands of every plugin stay complete without SoulPanel.

State: 2026-12-28. Read: Soulshale `dev` at `65939923e` (after beta.40), SoulKit `a892447`, slop2gether-theme 0.1.0 (`99fcaf4`), Soul2Web 0.2.1 (documentation only), the public LuckPerms wiki. **Nothing has been built or tried.** The [architecture plan](architecture.md) is a document of its own ("the architecture").

## Contents

1. How to read this
2. What others do, and why SoulPanel all the same
3. Rules everything follows
4. From the command to the open page
5. Commands
6. Rights
7. Attacks, and what stops them
8. The contract: one owner for every value
9. Saving, step by step, and every failure
10. The building blocks
11. Real pages built from them
12. Files
13. Views a plugin brings itself
14. Proposals, log, undo
15. The hosted website and self-hosting
16. Data protection
17. Settings
18. Speed and cost
19. Steps, and what is left out
20. Licence
21. Assumptions
22. Sources

---

## 1. How to read this

| Mark | Meaning |
|---|---|
| **[R]** | read in public documentation, or in Soulshale's or our own code at the state above; not tried |
| **[A]** | assumption; section 21 says what confirms it |
| **P1** … **P3** | the step in which it comes, section 19. Without a mark: P1 |

Words: the **owner of a value** is the plugin whose value it is. A **page** is what a plugin describes; a **block** is a part of it; a **field** holds one value; an **object** is one of many similar things (a region, a plot). A **session** is one open browser. The **service** is the small program that delivers the website and passes encrypted messages on.

## 2. What others do, and why SoulPanel all the same

### 2.1 LuckPerms' web editor

From its public wiki [LP1] [LP2] [LP3]; its source was not opened. Licence of plugin, website and helper services: MIT.

| | LuckPerms [R] | SoulPanel |
|---|---|---|
| Start | `/lp editor` gives a link; the scope can be chosen (all, groups, one user) | the same: `/soulpanel`, or for one plugin or page |
| Way of the data | the data are uploaded to a store (bytebin); the link names them. Live messages go over a message channel (bytesocks) | one live connection through the service, nothing is stored |
| Protection | messages are signed, but readable by the services in between; a browser that is not known has to be trusted by a command | encrypted from browser to game server, key only in the link; a new browser is confirmed by a command |
| Saving | over the live connection, or a command to copy | over the live connection |
| End | server stops, the person leaves the game, time | the same, but settings decide how long after leaving |
| Rights inside the editor | not described | section 6 |
| Two people at once | not described | recognised for each value, section 8 |
| Self-hosting | possible, "in general not recommended"; Docker Compose, then proxy, domain and certificate by hand; five addresses in the config | one container, one address in the settings |

### 2.2 Soul2Web of MegaPanel

It exists since 2026-12-25 for Soulshale (Apache-2.0) and is good work [S2W]. It is a **web server inside the game server**.

| | Soul2Web 0.2.1 [R] | SoulPanel |
|---|---|---|
| Reachable from outside | needs a port and, to be safe, a proxy with a certificate; from the start only from the server's own machine | nothing to open; works at any host |
| Between browser and server | nobody | the service, which cannot read anything, but delivers the page (7.4) |
| Settings of plugins | nine kinds of fields, one form for each plugin | the same kinds and many more, several pages |
| Contents (tables, regions, plots) | the plugin writes its own web page | blocks, no web code |
| Rights | one permission for each plugin | for each plugin, page, field, object and kind of action |
| People without a game account | the console's link | guests with a role |
| Two people at once, edits by hand | not in its protocol | recognised for each value |
| "Saved" | what the plugin answers | only once it is on the disk |
| Public web apps, maps, own ports, own web code | **yes, its strength** | no |

**Honest result:** whoever wants simple forms and has a domain with a proxy is served by Soul2Web today. SoulPanel is worth building for three reasons: no port and no certificate; finely divided rights with guests and proposals; and contents that can be changed without a plugin author writing a website, with conflicts and honest answers. If only the first reason counted, an outgoing connection for Soul2Web would be the smaller work.

**Nobody should describe settings twice.** The plugin author describes once, for `<plugin id>:panel`. SoulKit can answer Soul2Web's `<plugin id>:web` from the same description for plain settings pages (P3, a small translator: its field types are a part of ours). The other way round is not possible: Soul2Web asks plugins to refuse every caller but itself [R]. A common form for simple settings would be welcome; nothing depends on it.

### 2.3 Others

Editors in the browser are usual for permissions (LuckPerms) and profiles (spark's viewer, on the same two helper services). For configuration files there are third-party tools that load files into a website and write them back. Hosting panels edit files as text. We found none that hands a change to the running plugin instead of its file; that is the difference in section 8. *This was a short search, not a complete survey.*

## 3. Rules everything follows

1. **SoulPanel never writes, reads or replaces a file of another plugin.** It asks the plugin that owns the value.
2. **The game server decides.** The website shows only what a person may see, but every request is checked again on the server.
3. **The site is not trusted.** Whatever comes from the browser may come from a malicious page.
4. **What is shown is true:** "in force" and "saved" are two statements, and neither is guessed.
5. **Nothing is silently overwritten.**
6. **Never the only way.** SoulPanel offers nothing that a file or command of the plugin does not offer.
7. **It costs next to nothing without a session,** and with one nothing is sent that nobody looks at (section 18).
8. **A small server sets up nothing:** operators (level 4) may, everybody else may not.
9. **Passwords never leave the server.** The page says "is set"; a new one can be typed.
10. **An author who does nothing special gets a safe result:** what is not marked as harmless counts as dangerous.

## 4. From the command to the open page

```mermaid
sequenceDiagram
    participant P as Person in the game
    participant S as Game server (SoulPanel)
    participant W as Service
    participant B as Browser
    P->>S: /soulpanel
    S->>W: connects outwards, opens a room
    S-->>P: link (only in this person's chat)
    P->>B: click
    B->>W: page, then joins the room
    B->>S: key exchange with the secret of the link (the service sees noise)
    S-->>B: code 482913
    B-->>P: "Type /soulpanel yes 482913 in the game"
    P->>S: /soulpanel yes 482913
    S-->>B: what this person may see
```

- **The link** works for 10 minutes and for one browser: the one that is confirmed. Its secret stands behind the `#`, which browsers do not send to any server. The page removes it from the address bar at once.
- **The code** ties the browser to the person: only the page they have in front of them shows it. A browser is recognised for the session it was let into, also after a restart. A new link always needs a new code: a browser that needs none for new links was planned (`links.remember-browser`), but Soulshale wants it only within one session that can be seen and ended in the game.
- **Before the code nothing is sent,** not even the name of the server or the list of plugins.
- **Reloading the page** goes on without a new link. So does a restart of the game server, if the person is back in the game (`sessions.survive-restart`): some settings need one.
- **From the console** the same works; the code is then typed on the console. A link in the console stands in the server's log, which does no harm because of the code.
- **A session ends** with *End session* in the browser, `/soulpanel end`, 30 minutes without use, 8 hours in any case, 30 minutes after its person left the game (meanwhile nothing can be changed), a ban, the loss of the last right, or `/soulpanel stop`. Unsaved changes stay visible in the page, can be copied as text, and cannot be saved any more.

## 5. Commands

| Command | Does | Right |
|---|---|---|
| `/soulpanel [plugin] [page]` | link for everything, a plugin or a page. **The scope is a limit,** not only the start: such a session reaches nothing else | `soulpanel.use` |
| `/soulpanel yes <code>`, `no <code>` | confirms a browser or refuses it | who asked for it |
| `/soulpanel allow <number>`, `refuse <number>` | answers a question about a dangerous change (6.6) | who is asked |
| `/soulpanel sessions` | own open sessions; with the right those of all | `soulpanel.use`, `soulpanel.sessions.others` |
| `/soulpanel end [number, person or all]` | ends sessions at once | the same |
| `/soulpanel invite <name> <role> [time]` | link for somebody without a game account (6.7) | `soulpanel.invite` |
| `/soulpanel guests`, `guest open <name>`, `guest remove <name>` | shows them, makes a new link, removes them | `soulpanel.invite` |
| `/soulpanel roles`, `test <person> <right>` | which roles there are; who decides about a right, and why | `soulpanel.roles` |
| `/soulpanel proposals` | what waits for a decision (14.1) | `soulpanel.use` |
| `/soulpanel log [person or plugin] [page]`, `undo <number>` | what was changed; takes it back | `soulpanel.log`, `soulpanel.undo` |
| `/soulpanel stop`, `start` | ends everything and lets nothing new begin; stays so after a restart | `soulpanel.stop`; `start` only on the console |
| `/soulpanel reload`, `status` | reads settings and roles again; state, service, version | `soulpanel.reload` |

**Names.** `/soulpanel` alone from the start. `/panel` is left free: other plugins and hosts use the word **[A]**. We suggest `/spanel` as an extra name in `commands.extra-names`; it is taken only if nobody else has it. Our own plugins get a second door: `/soulguard panel`, `/soulplots panel`, `/souledit panel` and `/soulworlds panel` do what `/soulpanel <plugin>` does, and say in one line what is missing if SoulPanel is not installed.

## 6. Rights

### 6.1 Who there is

| | Proves who they are | Rights come from |
|---|---|---|
| **Player** | is in the game and types the code | the server's permission plugin, or being an operator |
| **Console** | types the code there | everything but what is fixed (6.8) |
| **Guest**, without a game account | was invited; the inviter types the code | a role, and never more than the inviter has at this moment |

### 6.2 What can be allowed

A right has a verb and a place:

```text
soulpanel.<verb>.<plugin>.<page>.<part>
soulpanel.edit.soulguard.regions.flags.pvp
soulpanel.edit.soulguard.regions            every field of a region
soulpanel.see.soulguard                     every page of SoulGuard
soulpanel.see                               everything
```

| Verb | Allows |
|---|---|
| `see` | seeing the page, the part, its values. Every other verb needs it as well |
| `edit` | changing values |
| `make`, `remove` | new objects; removing them |
| `do` | the buttons of a page: `soulpanel.do.soulplots.plots.clear` |
| `import`, `export` | files in and out |
| `propose` | saving as a proposal instead of a change |
| `approve` | deciding about proposals; needs what the proposal itself needs, too |
| `power` | touching what is marked as giving power (6.5), besides `edit` or `do` |
| `private` | seeing what is marked as private, such as addresses of players |

**What somebody may not see does not exist for them:** not in the menu, not in counts, not in a search, and a request for it is answered exactly like one for something unknown. A field one may see but not edit is shown as text with a lock and the name of the missing right.

### 6.3 Who decides, in this order

```mermaid
flowchart TD
    a["Request from a browser"] --> b{"Stopped, session over,<br/>or outside the scope of the link?"}
    b -- yes --> no["No"]
    b -- no --> c{"Fixed or locked by the settings?"}
    c -- yes --> no
    c -- no --> d{"The permission plugin says No<br/>on any step of the way?"}
    d -- yes --> no
    d -- no --> e{"It says Yes on any step,<br/>or one of the roles allows it?"}
    e -- no --> no
    e -- yes --> g{"Guest: does the inviter<br/>have it now, too?"}
    g -- no --> no
    g -- yes --> h{"Gives power?"}
    h -- yes --> i["right 'power', then a question in the game"]
    h -- no --> yes["Goes to the plugin that owns the value,<br/>which checks it again"]
```

- **"The way"** is the right itself and everything above it: `…regions.flags.pvp`, `…regions.flags`, `…regions`, `…soulguard`, `soulpanel.edit`. So a grant for a page covers its fields, with or without a permission plugin that knows wildcards.
- **A No from the permission plugin always wins there,** also over a more exact Yes. We cannot see whether an answer comes from a wildcard, so the safe reading counts. Whoever wants "only this one field" grants that field and nothing above it.
- **Within a role the more exact entry wins, and at the same exactness the No,** as for the keys of SoulMCP. A `-` limits its own role only; several roles add up.
- `/soulpanel test Mia edit.soulguard.regions.flags.pvp` says who decided.

### 6.4 Roles

Nobody wants to grant a hundred rights. A role is a named set, in `roles.toml`. Somebody has it through the right `soulpanel.role.<name>` in the permission plugin, so groups work as usual: `/lp group moderator permission set soulpanel.role.moderator`.

Ready from the start:

| Role | Holds | Who has it |
|---|---|---|
| `admin` | everything, with a question in the game for what gives power | **operators of level 4** (6.10) |
| `look` | `see`, without private values | nobody |
| `propose` | `see` and `propose` | nobody |

As examples in the file, switched off until the `#` is removed:

```toml
# Watches over regions and plots. No settings, nothing that makes the console run commands.
[roles.moderator]
rights = [
  "see.soulguard.regions", "edit.soulguard.regions.flags", "edit.soulguard.regions.members",
  "see.soulplots.plots", "edit.soulplots.plots", "do.soulplots.plots", "-do.soulplots.plots.delete",
]

# Builds the event worlds: only regions whose name begins with event_, in the world creative.
[roles.event-team]
rights = ["see.soulguard.regions", "edit.soulguard.regions", "make.soulguard.regions"]
only = { "soulguard.regions" = ["creative/event_*"] }

# Prices and texts of the shop, nothing else on the server.
[roles.shop]
rights = ["see.shop", "edit.shop", "import.shop.items", "-edit.shop.settings"]

# Keeps the server running: settings of all plugins, but no regions, plots or people.
[roles.technician]
rights = ["see.*.settings", "edit.*.settings", "power.*.settings"]

# Tries things out: everything they do waits for somebody else's yes.
[roles.trainee]
base = "moderator"
as = "propose"
```

- `base` takes over another role. `as = "propose"` turns every allowed change into a proposal.
- `only` names objects a role is limited to, for each page, by their id with `*`. What it names must fit both before and after a change: nobody moves an object out of their limit or into it. It exists in roles only; a permission plugin cannot be asked for "which names".
- **Own things (P3):** `only = ["own"]` lets players edit what belongs to them, such as their plot. The owner of the values says what is whose. The contract has the place for it from the start (`own` in 8.3).
- A `*` can stand for the plugin, so a rule holds for plugins installed later. `settings` is the usual name of a settings page.
- A mistake in `roles.toml` keeps the roles from before and is named with its line. At the start of the server only the three that are always there count then.
- **To see a page one needs the right for the page itself,** not only for one of its fields. A page reached by a role that is limited to some objects shows only those, in the table, its numbers and the search.

### 6.5 What gives power

Some settings are more than settings. **Example from our own plugin:** SoulGuard has flags such as `console-command-on-entry`: the console runs commands when somebody enters a region. Whoever may set this flag can make themself operator. The same holds for permissions of any kind, commands in menus, addresses to load files from, paths, and switches that turn protection off.

| Mark | Meaning | What happens |
|---|---|---|
| `normal` | harmless or easy to take back | saved |
| `careful` | can hurt many or cannot be taken back: delete 50 regions, switch protection off for a world | the page names the effect and asks |
| `power` | can give rights, run commands, load or name files, open the server to others | needs `power`, **and** a yes in the game |
| `secret` | password, token | only "is set"; can be replaced, never read; besides like `power` |
| `private` | tells something about people | only with `private` |
| `locked` | not through SoulPanel | shown with the way to change it, or not at all |

- **The author marks. No mark counts as `power`,** so forgetting is safe and visible: the author is annoyed at once, not the server owner later.
- In our plugins every setting and flag stands in a list with its mark, which a test compares: a new one without a decision fails the check.
- The owner of the server can make marks stricter in SoulPanel's settings (`marks.power`, `marks.locked`), also for foreign plugins. Making them weaker is possible only in the file, not in the browser.
- **A mark can depend on the value:** raising a limit above a bound, or `*` for everybody, can be `careful` while the rest is `normal`.

### 6.6 The question in the game

For `power` and `secret` the browser is not enough. The server sends the person a message in the game, or on the console for its sessions:

```
SoulPanel » Your browser wants to change something that gives power:
  SoulGuard · region spawn · console-command-on-entry: none → "give %player% bread"
  Allow · Refuse
```

- **The text is made on the server from the checked request,** never taken from the browser. A malicious page cannot change something and show something else here.
- The yes counts for exactly these values, once, for 5 minutes. Several such changes of one save are one question with a line for each, 20 at most, and every line shows the whole new value. What is too much or too long to be read there is refused: nobody can agree to what they have not seen.
- Whoever leaves the game while it asks has not agreed.
- `confirm.power = "self"` is the default. `"other"` asks everybody else in the game who may do the same (two pairs of eyes), and the first answer counts; `"console"` only the console. There is no "never". The console is always asked itself: whoever sits there can change the setting.
- For a guest the inviter is asked, and with them everybody with `approve` who may do it. (The inviter has to be in the game in any case, 6.9.)
- If with `"other"` nobody is there who may, the change waits as a proposal; a secret is refused then. Whoever agrees to somebody else's proposal is the second pair of eyes and is asked themself.

### 6.7 People without a game account

`/soulpanel invite Lena shop 3d` makes a link for Lena. She opens it and tells the inviter the code she sees, on the phone or in a chat. The inviter types it. So the link alone is worth nothing, wherever it was sent.

- **Never more than the inviter has now.** If they lose a right, so does Lena, at once. If they lose `soulpanel.invite` or are banned, she is out.
- Only roles whose every right the inviter has can be given; otherwise the command names what is missing. Guests cannot invite.
- An invitation ends after the time given, 7 days at most (`guests.valid-days`). Each new link needs a new code (section 4).
- **When can she come?** After an invitation the server waits for her for up to 24 hours (`guests.wait-hours`), whether the inviter is there or not, also over a restart. Later somebody types `/soulpanel guest open Lena`, which gives a new link. A door that is always open needs a lasting connection; self-hosted services can allow it (`guests.standing`, P3).
- Everything she does stands in the log under her name and the inviter's.

### 6.8 What nobody can do through SoulPanel

Fixed, no setting:

- changing SoulPanel's own roles, guests, service address, marks, log. They can be seen with the right, and changed by command or file. *Otherwise one confirmed click would open everything for good.*
- keys, rights, questions and log of SoulMCP. SoulMCP keeps the same rule for itself; neither may be a way around the other.
- reading a secret.
- giving somebody a right one does not have.
- calling a function of a plugin that its page does not name.

### 6.9 Rights that change while a page is open

- **A session never gains anything.** Its ceiling is what its person had when it was opened. New rights count with the next link. So no change made in the panel can widen the session that made it.
- **It loses at once.** The server announces changed permissions [R]; SoulPanel works them out again, and pages, fields and buttons disappear. Before each save, each question and each piece of a file they are worked out once more, not taken from memory.
- What was typed on a page that has gone stays readable until the tab is closed, and cannot be saved.
- **Out of the game nothing can be changed.** Permission plugins need not answer for players who are offline, and one common one does not [S2W]. Soulshale lets them say that they cannot tell (`UNKNOWN`), but "not set" (`UNDEFINED`) can still mean that a plugin does not make this difference, so SoulPanel does not ask for it: whatever else is answered, a change of somebody who is not in the game is refused with the reason that changes are only possible in the game, and what was typed stays in the browser until they are back. A denial is certain: it is refused as a missing right, and the page loses it at once. For guests the same holds while their inviter is away. Rights are never remembered for a change; what the server said last only decides what the page still shows, for `sessions.after-leaving-minutes` (30), and can only shrink. `/deop`, a ban, the whitelist and `/soulpanel end` count at once: the server is asked anew before each answer, and every five seconds while somebody is out of the game, as it does not announce a ban or a change of the whitelist. Whoever is banned, or missing on a whitelist that is on without being an operator, has no session any more, and the same goes if the server cannot say. A whitelist counts for whoever is still in the game as the server has it: they stay until they are removed or leave. 0 ends the session with leaving.

### 6.10 A small server

An operator types `/soulpanel`, clicks, types the code, and changes what they like; questions come only for what gives power. No role, no file, no permission plugin. **Only operators of level 4 count,** which is what `/op` gives unless the server was set up otherwise; helpers of level 1 to 3 get nothing by themselves. `rights.operator-level` lowers it, and `/soulpanel` says so to an operator whose level is too low.

## 7. Attacks, and what stops them

### 7.1 The link

| What happens | What it brings |
|---|---|
| It is passed on or read by others (stream, screenshot, log, chat) before it was used | the stranger's browser gets a code nobody types. After three wrong codes, or a "no", the link is void |
| Somebody is faster than its owner | up to three browsers may wait at a link, each with a code of its own. The owner types the one on their own screen; the others are sent away and the game says that there were some |
| Somebody tricks a person into typing a code ("type this in chat") | **this works** if the person has just made a link or invitation and hands both over. The game answers a code with the browser and the scope, and a button to end it |
| It is found later (browser history) | the site removes the secret from the address and never sends it on, but a browser may have noted the address before (Firefox does, in its history). It is worth nothing there: a link works once and for a few minutes |
| A code is guessed | six digits, three attempts for a link; and only the person who made the link can type |

### 7.2 A session

| What happens | What stops it |
|---|---|
| A shared computer, the tab stays open | 30 minutes without use; `/soulpanel end` from the game |
| A browser is stolen with its open session | it is recognised only for this one session, which `/soulpanel sessions` shows and `/soulpanel end` ends; its coming back after a break is told in the game |
| The service repeats, swaps or leaves out messages | every message is numbered and sealed; a gap ends the connection, a repeated order runs once (8.6) |
| Another plugin calls the functions of a panel | changing functions are restricted: sandboxed plugins need the owner's grant. Native and Java plugins can do everything anyway [R] |

### 7.3 Raising one's own rights

| Way | What stops it |
|---|---|
| Changing the settings of the permission plugin | its pages are `power`: right, question in the game, log. The session itself gains nothing (6.9) |
| A setting that runs commands (`console-command-on-entry`, menus, join commands) | marked `power`; unmarked settings count as `power` |
| SoulPanel's or SoulMCP's own rights | fixed (6.8) |
| Inviting oneself as a guest with a better role | a guest is capped by the inviter |
| A proposal that hides something | the approver sees the server's own comparison; `power` asks them in the game, too |
| Many small steps | each is in the log with old and new value. **Honest: whoever has `power` for a permission plugin is in effect an owner.** Give it accordingly |

### 7.4 The website itself is malicious or was taken over

This is the attack encryption does not stop: **whoever delivers the page delivers the program that holds the key.** Such a page can show false things, read all that this person may see, and send changes in their name.

| It still cannot | Because |
|---|---|
| do more than the person may, or anything outside the scope of the link | the server checks (6.3) |
| give rights, run commands, change secrets | question in the game with the server's own text (6.6) |
| read passwords | they are never sent |
| hide what it did | the game tells each save in one line, the log has old and new values, `undo` takes it back |
| do it for ever | the session ends; the site holds no lasting key of the server |
| reach other servers | each session is its own room with its own key |

**A service that is not open to everybody** (7.6) changes nothing about that: its password decides who gets the page, not what the page may do.

What we do besides: the website is built in public from the repository, and each release names the checksum of every file; the service delivers no script from elsewhere and no inline script; a check compares what `soulshale.org` delivers with the release every day **(P2)**. What remains: during an attack nobody notices, regions, plots and settings that are not `power` can be changed or read. **Whoever does not accept that hosts the site themself** (15.3). The documentation says it in these words.

### 7.5 A malicious plugin or file

- A native or Java plugin has the whole server already; SoulPanel adds nothing to its power. Its texts are shown as text, never as HTML.
- A sandboxed plugin's pages carry "runs in a sandbox". It can ask for input, so the page always names the plugin that asks, and a field of the kind password is offered by the panel only for `secret` values.
- Files: section 12.3.

### 7.6 A service that is not open to everybody

For a trial, or for one's own servers alone, the operator can set a password and tokens ([hosting](hosting.md#only-for-some-people)). Both are off by default and cost nothing then.

| | |
|---|---|
| **Browsers** | get neither the panel nor `/ws` before the password was typed. Then they have a cookie for 30 days (`__Host-`, `Secure`, `HttpOnly`, `SameSite=Strict`): when it ends, sealed with a key made of the password and the tokens, so that nobody without a token can try passwords by making cookies. It names nobody, counts after a restart, and no more after a new password or token |
| **Game servers** | show a token with the first request, `site.token`. Without the right one no room is opened; the game and the console say so, and a session that is open ends |
| **Guessing** | 20 wrong ones an hour for an address, passwords and tokens together, then right ones are refused, too. A /48 of IPv6 has four times that. Comparing takes the same time whatever was wrong |
| **Where it stands** | only in the environment or a file of the service, and in `config.toml`. Never in a log, a message or the browser's address |
| **Open all the same** | `/healthz`, `/version.json`, the page about privacy, and the page that asks |

It says who may use the service. Who gets into a game server is still decided by the link, the code and the rights there.

### 7.7 A game server of somebody else

Anybody may run a game server with the hosted website, also one made to deceive. Its link leads to a page with our look and its own words.

| What it tries | What stops it, or does not |
|---|---|
| Looking like the website itself, to get a password | every page says which game server it comes from, that the website only passes it on, and to type no password of an account. **Whoever does so anyway is not stopped** |
| Giving a file that does harm once opened, with our address as where it came from | a file whose ending a computer runs, or shows as a page, is saved with `.txt` behind it |
| Leading elsewhere | a link shows the address it leads to; no page, picture or script is loaded from elsewhere |
| Learning who somebody is | it gets the kind of browser and the language, and a key by which it knows the browser again within this session. Each session has a key of its own, so game servers cannot tell by it that they have the same browser before them. It gets no address |
| Using up the service | the less is left, the less one address gets ([hosting](hosting.md#what-is-limited-and-what-is-not)) |

## 8. The contract: one owner for every value

A plugin takes part by offering the functions of `<plugin id>:panel` over Soulshale's calls between plugins (`soulshale.interop`), like `<plugin id>:tools`. It works for native, WASM and Java plugins, without knowing SoulPanel, and anybody may read it, for example SoulMCP. This section says what the contract promises; its messages are in the architecture, section 4.

### 8.1 Where the truth is

- **Each value has exactly one owner:** the plugin that offers it. SoulPanel keeps no copies beyond the open page and the log.
- **The truth is the owner's live state.** The file is how the owner remembers it. If the two differ, the owner says so:

| State of a value | Shown as | How it comes about |
|---|---|---|
| live = file | nothing special | the normal case |
| in the file, not yet live | "from the next restart: 20 (now 10)", or "after a reload" with the button to do it | settings that need it; a file edited by hand and not read again |
| live, not yet in the file | "in force, being saved" | regions and plots are written some seconds after a change [R] |
| live, and the file refuses | "in force, **not saved**: regions.yml was changed by hand. Type `/rg load -f` or undo the edit" | SoulGuard keeps such a conflict apart and says so [R] |
| the file cannot be read | the page can be read; saving is refused with file and line | a mistake in the file |

- **Why SoulPanel never writes the file itself:** the plugin has its own state in memory and writes it later, at the latest when the server stops. It would write over what somebody else has put there. And a file does not say whether a value is right, or that others depend on it.

### 8.2 Edited by hand or by command while a page is open

- **By command, by another plugin, by a second browser:** the owner tells it with the event `<plugin id>:panel-changed`. The page shows the new value at once where nothing was typed, and marks a conflict where something was.
- **By hand in the file:** the owner notices at the next opening of a page and before each write. The page says "3 settings in config.toml are not loaded yet", names them, and offers to load them.
- An event that gets lost harms nothing: each save compares again.

### 8.3 Versions, for each value

- With each value the page gets a **version**: a short text only the owner understands. SoulKit makes it from the content of the value, so nothing has to be counted or stored, and it is right after a restart and after edits by hand.
- A change names the version it is based on, **for each field**, not for the file or the object. Two people who change different flags of the same region do not disturb each other.
- If the version differs, nothing is changed and the answer has the present value. If the present value already is the wanted one, it counts as done.
- Lists of people and similar sets are changed by `add` and `take`, not as a whole: two people can add a member each at the same time.
- A new object says "must not exist yet"; a removal names the versions of what was shown, so a region somebody has just changed is not removed unseen.
- With `own` an object can say to whom it belongs, for roles limited to one's own things (P3).

### 8.4 What a save answers

| Answer | Shown | Means |
|---|---|---|
| **in force** | "In force" | works now |
| **after reload** / **after restart** | "Counts after …" | accepted and written, not live |
| **saved** | "Saved" | **on the disk.** Never shown earlier |
| **refused**, with field and reason | the reason at the field | nothing of this plugin's changes happened |
| **conflict**, with the present value | both values side by side | the same |
| **busy**, **stopping** | "Try again" | the same |
| **unknown** | "It is not certain whether this was saved. SoulPanel looks as soon as the plugin is back" | the plugin was stopped in the middle |

"In force" and "saved" come separately when the owner writes later: first "In force · being saved", then "Saved". An owner that cannot save says so and goes on trying; the page keeps the warning. SoulPanel goes on asking, too, and writes the end into its log when it is known.

### 8.5 Several changes together

- **Within one plugin all or nothing:** the owner checks everything first and changes everything in one step. Refused means that nothing has changed.
- **Exception, said openly:** if a plugin keeps settings and contents in several files, a crash between two of them can leave one written and one not. The page then shows after the start for each value whether it is there.
- **Across plugins there is no all or nothing.** SoulPanel asks all of them to check first; if one refuses there, nothing is sent to any. If one refuses afterwards, the bar says: "SoulGuard: saved. SoulPlots: refused, plot 3;-1 is being cleared." What was refused stays as an unsaved change. Nothing is taken back by itself, since that could fail as well.

### 8.6 No order runs twice

Each save has a number SoulPanel makes up. A plugin that sees a number again answers what came of it. After a crash it may have forgotten the number; then the versions protect: a repeated change finds the wanted value and counts as done, or finds another and is a conflict. Work on the ground of a world (clear a plot, copy a world) keeps its number on the disk, as SoulPlots does already [R].

**After "unknown" SoulPanel never sends the change again by itself.** It asks for the state and shows it.

### 8.7 Plugins that cannot take part

A Java plugin that only has a config file, and was not written for this, **is left out.** The page "Other plugins" names it with its version and says: "This plugin has no pages for SoulPanel. Its settings are in its own files." No file is shown or written: it may hold passwords, the plugin would not notice the change or would write over it, and "saved" would be a guess.

What is possible honestly: its author adds the interface (an example in Java comes with the documentation); or somebody writes a small companion plugin that offers pages and uses the **official programming interface** of the other plugin, including its way to save. Such pages name both plugins.

### 8.8 Large contents

Thousands of regions or plots come in pages of 100. Search, sorting and filters run at the owner, which has the data in memory; the browser never gets everything. A list looks at a snapshot beside the tick. The owner says which columns can be sorted and searched, so nobody is offered what would be slow. Between two pages things may change; the list then says "changed, reload", and nothing jumps while somebody reads. The number of rows is given if the owner knows it, otherwise "more than 1,000".

### 8.9 What an author has to do

With SoulKit: name the settings (`settings!` knows type, range, default and explanation already), mark what gives power, and give three functions for contents: list, get, apply. Versions, conflicts, all or nothing, numbers of orders, the two answers and the event come from SoulKit. **A test kit** plays a panel against the plugin: old versions, the same order twice, a wrong value among right ones, a full disk, a stop between "in force" and "saved", an edit by hand. What does not keep the contract fails there and not at a server owner's.

## 9. Saving, step by step, and every failure

1. Changes collect in the page. A bar says how many and where, across pages and plugins. What stands in a line with "Add" and was not added counts as one: it stays there like any other change, nothing is made of it by itself, and saving leads to it first.
2. *Save* shows a summary: old and new value, grouped by plugin, with marks ("needs a restart", "gives power").
3. The server checks session, rights and limits, then type and range by the plugin's description, then asks the plugin to check.
4. `power`: question in the game.
5. The plugin applies. The page shows the answer for each plugin.
6. A line in the log; for the person in the game one line, "4 settings of SoulGuard saved", if they want it (`messages.saves`).

| What happens | What the person sees | What is true |
|---|---|---|
| **The site is offline** | `/soulpanel` says so after 10 seconds, names the reason, and the commands and files that do the same | nothing happens; the game notices nothing |
| **The link has expired** | "This link is over. Type /soulpanel for a new one" | no contact with the server |
| **Connection lost** in the browser | the page can be read, saving waits; reconnects by itself, after 1, 2, 4 … 30 seconds | the session stays for its idle time |
| **Lost during a save** | "Looking whether it arrived"; after reconnecting the result | asked by its number, never sent again |
| **Two people change the same value** | the later one sees both values, with who and when if known, and chooses | the first change holds |
| **Wrong value** | at the field at once; what only the plugin can judge, after the check | nothing changed |
| **Value removed meanwhile** (region deleted) | "This region is gone. Make it again with your values?" if one may | nothing changed |
| **Plugin reloaded** | "SoulGuard is starting again"; the page comes back with fresh values, typed changes stay | a save then counts as unknown and is looked up |
| **Plugin switched off or removed** | its pages stay readable and say so; saving is off; typed values can be copied | nothing sent |
| **Plugin updated**, fields are different | the page is drawn anew; typed values whose field still exists stay, others are listed | |
| **Server stops** during a save | "The server is stopping" | the owner finishes its writing while it stops, as today. What was not answered is unknown |
| **Server crashes** during a save | the same after the connection is gone | at the next start SoulPanel compares what was open with what is there and writes the result into the log; the page shows it if the person comes back |
| **SoulPanel itself is reloaded** | reconnects | open saves as after a crash |
| **Disk full** | "In force, not saved: the disk is full" | the owner goes on trying |
| **Right taken away meanwhile** | the button disappears; the save is refused, naming the right | nothing changed |
| **Too much at once** | "Wait 10 seconds" | limits of 17 |
| **Site and plugin have different versions** | works within the same main version; otherwise "Update SoulPanel on your server", with both versions | architecture 5.4 |

**Settings that need a restart, honestly.** Most count at once. As of today only after a restart: SoulEdit: the memory for clipboards and what its reference names; SoulGuard: `op-permissions`; SoulPlots: `op-permissions`, `commands.familiar-names`, `schematics.paste-on-top`, `schematics.paste-road-on-top`, `queue.max-iteration-time`, and for areas everything that shapes the ground, new areas and removed ones [R]. The page says it at the field **before** one saves, and collects them: "2 changes wait for a restart".

## 10. The building blocks

### 10.1 How a page is made

An author describes **what** there is, not how it looks. A page is a tree of blocks; the website arranges it. Good results come without any layout; whoever wants more has a few words for it.

- **Without layout:** sections one below the other, each setting a row with name, explanation and control. This is what SoulKit makes from `settings!` alone.
- **With layout:** `columns` (up to 3, with weights), `tabs`, `cards`, `aside` (beside the main part), `size` of a field (`short`, `half`, `full`), `quiet` for what is rarely needed (folded). On a phone everything is one column in the order of the description.
- **Not possible:** colours, fonts, pixels, HTML. So every page works in light and dark, on a phone and with a keyboard, and a new design of the site needs no plugin.

**Every block has** an id, a title, a help text (one sentence, more behind "?"), a mark (6.5), `when` (10.8), and the same states:

| State | Looks like |
|---|---|
| loading | its shape in grey (Skeleton), so nothing jumps |
| empty | what would be here and the button to add the first one (EmptyState) |
| error | reason and "try again"; the rest of the page works (Notice) |
| no right to see | is not there |
| no right to edit | text with a lock and the missing right |
| changed | a mark and "back to 10" |
| conflict | both values, choose (ConflictReview) |
| waits | "counts after a restart: 20" |
| unknown block | 10.10 |

**Texts** are English, or a table by language; the site takes the person's language or English. The site's own words are English.

**Keyboard, touch, phone:** everything can be done with the keyboard; targets are at least 44 px on touch; nothing depends on pointing without clicking or on colour alone; what can be dragged has buttons, too. The theme follows these rules already [R: UX.md, AGENTS.md], own components have to.

### 10.2 Fields

One value each. *Theme* names the component of slop2gether-theme; **missing** means that we build it, first as our own component, then offered to the theme.

| Block | For | Data and checks | Keyboard and phone | Theme |
|---|---|---|---|---|
| `switch` | on or off | yes/no | space | Switch in SettingRow |
| `three-way` | not set, allow, deny | one of three | arrows | SegmentedControl |
| `text` | short text | length, pattern in words ("letters and digits") | | TextField, AffixField |
| `long-text` | several lines | length, lines | grows | Textarea |
| `code` | list-like texts, scripts, JSON | length; the plugin's mistakes at the line | Tab leaves it with Escape | CodeEditor |
| `number` | quantity | whole or not, from, to, step, unit; word for a special value ("-1 = no limit") as a switch beside it | arrows; number pad | NumberField |
| `slider` | feel matters more than the number | from, to, marks | arrows; value can be typed | Slider |
| `range` | from–to | both ends, least distance | the same | RangeSlider, or two NumberField |
| `duration` | 30 s, 5 min, 7 days | least, most, units; "never" | number and unit | **composed:** NumberField with Select (the theme's Duration only shows) |
| `date`, `time` | an instant, times of day | bounds, time zone of the server named | typing or calendar | DateField, TimeField |
| `choice` | one of a few or many | words with names and explanation; fixed, or asked from the plugin (10.8) | up to 4: visible; up to 12: menu; above: search | SegmentedControl, Radio, ChoiceCard, Select, Combobox |
| `choices` | several of a set | most | search, checkboxes | MultiSelect, Checkbox in FormGroup |
| `color` | colours | `#rrggbb`, or the game's 16 names, or `none` | names, hex by typing | ColorField, ColorSwatches |
| `mc-text` | text of the game with colours | codes and tags the plugin allows; length without them; placeholders as chips | buttons for colour and bold; **preview** as chat, title, sign or item name | **missing** (preview and colour bar); Textarea below |
| `secret` | password | "is set"; typing replaces; "remove" | never shown | PasswordField |
| `block` | block with its properties, or a pattern | names of this server's version; the plugin says which are allowed | search by name; properties as menus | **missing:** Combobox with properties |
| `item` | item, with amount | the same; more (name, enchantments) as a detail page | search | **missing:** the same |
| `entity`, `biome`, `sound`, `enchantment`, `id` | things of the game | names of this server, data packs included | search | Combobox |
| `player` | a person | UUID with name; search among those the server knows, only with the right to see them; an unknown name is looked up by the server | search | ContactPicker |
| `group` | a permission group | from the groups provider, otherwise typed | search | Combobox |
| `permission` | a node | allowed letters; suggestions are the registered nodes | search | Combobox |
| `world` | a world | loaded and known ones | menu | Select |
| `position` | x, y, z, with direction and world | within the world | three numbers; **"where I stand"** takes it from the game | **composed:** NumberField ×3, Button |
| `area` | cuboid or polygon | text form of SoulKit; within the world; most blocks | corner fields; **"my selection"** takes SoulEdit's | **missing:** with `map` |
| `inherit` | a value that can come from above | shows where it comes from: "10, from the server's settings" | button "set here" / "take from above" | **missing:** row around any field |

**Pictures of items:** the game's textures belong to Mojang, so the site delivers none. An item is shown with its name and a field in its map colour. Loading pictures from a resource pack the person picks from their own computer is possible later.

### 10.3 Lists and groups

| Block | For | Data and checks | Theme |
|---|---|---|---|
| `section`, `group` | what belongs together, can be folded, can be nested | up to 4 levels | FormGroup, Accordion, Disclosure |
| `list` | values of one kind | most, repeated or not, own order or none | TagInput (short texts), ReorderableList (with order), MultiSelect |
| `records` | a list of small records, edited where they stand | fields of each, most, order | ReorderableList with Disclosure |
| `table-of-values` | free names with a value each: limit for each group | rule for names, most | EditableGrid |
| `people` | owners and members: players, groups, everybody | sets; changed by adding and taking | ActiveFilters, ContactPicker |
| `rules` | "if all of these are true": conditions of menus or shops | fields, comparisons, values the plugin names | FilterEditor |
| `flags` | many settings of which few are set | shows the set ones, "add" with search; each is a field of any kind | SettingRow, Combobox |

### 10.4 Tables, trees, objects

**`table`**: the most important block for contents.

| Part | What it does | Theme |
|---|---|---|
| Columns | kind as for fields, width, right-aligned numbers; the author says which stay on a phone, the others move into the row's detail | DataTable |
| Search, filter, sorting | at the owner (8.8); active filters visible and removable; kept in the address of the page, without values | SearchField, FilterEditor, ActiveFilters, sortable heads |
| Pages | 25, 100, 250 rows | Pagination, or LoadMore on a phone |
| Editing in the row | fields marked for it; Enter opens, Escape goes back; changes collect in the bar like all others | EditableGrid; InlineEdit |
| Several rows | choose, also "all 214 found"; then change one field for all, move, remove, or a button of the plugin. The server names how many and what before it happens; above 50 it is `careful` | SelectionActions, PropertyInspector ("mixed values") |
| Order by dragging | if the owner has an order (10.6) | rows of ReorderableList |
| New, copy, remove | a new row, or steps (10.5) | Button, Dialog |
| Empty, error | as everywhere; "nothing found" with "clear filters" | EmptyState |

| Block | For | Theme |
|---|---|---|
| `tree` | things below each other: parents of regions, categories. Open, search, choose; moving by menu, dragging later | TreeView, TreeTable; **missing:** dragging in the tree |
| `cards` | few objects with a picture or numbers: areas, worlds | Card in ResponsiveGrid |
| `detail` | one object: head with name and buttons, then any blocks. Has an address of its own, so other pages can lead to it | PageHeader, DescriptionList, Breadcrumbs |
| `master-detail` | list at the left, detail at the right; on a phone one after the other | ResizablePanels, MobileNavigationStack |
| `item-grid` | slots of an inventory: menus, kits, shops | **missing**, see 10.6 |

### 10.5 Doing something

| Block | For | Rules | Theme |
|---|---|---|---|
| `button` | an action of the plugin | names what happens ("Clear plot", never "OK"); mark; may ask for fields first; "can be undone" or not | Button, SplitButton, ActionMenu |
| Confirmation | `careful` actions | says the effect, made by the owner ("deletes 3 regions, 2 have children"); for removing much, typing the name | Dialog |
| `steps` | making something with several decisions: a world, an area of plots | each step is checked by the plugin before the next; back without loss; the last one sums up; nothing happens before it | FormSteps, ErrorSummary |
| `progress` | long work | share done, text, time so far; cancel if the owner can; goes on when the page is closed and is found again under "Work" | Progress, ActivityTimeline |
| `preview` | what would happen | the owner computes it without doing it | DescriptionList, TextDiff |
| `link` | to another page, also of another plugin; or an outside address, shown in full before it opens | leads nowhere if one may not see the target | TextLink |

### 10.6 Drag and drop

| What | How | Without dragging | Theme |
|---|---|---|---|
| **Order** in a list: priorities, places in a menu | a handle at each row; the line shows where it lands | buttons up, down, to the top, to the end; or the number of the place | ReorderableList |
| **Between groups:** item into another category, player from members to owners | groups beside each other, or a side list as targets | menu "move to …"; several at once | KanbanBoard; for tables SelectionActions with a menu |
| **Within a tree:** region below another parent (P2) | onto a row; what would make a circle takes nothing | menu "move below …" with search | **missing** |
| **Item grid:** menus, kits (P2) | 9 slots a row, 1 to 6 rows; drag swaps or puts, with Shift copies; from a list with search beside it | arrows move between slots, Enter takes and puts, Delete empties; on a phone tap the slot, tap the target | **missing** |
| **Areas on a map** (P2) | corners and edges, snapping to blocks | fields for the corners; "my selection" | **missing** |
| **Files** | onto the field, or anywhere on a page that has one | button "choose file" | FileInput |

A move is one change in the bar like any other, with "from place 7 to 2". It is sent as "this one behind that one" with versions, not as the whole list, so two people can sort at the same time. While a row is dragged nothing else moves; Escape puts it back; the result is said aloud for screen readers. A plugin that keeps a number for each thing (`order` of a table in the interface) gets new numbers instead, as few as possible.

### 10.7 Showing something

| Block | For | Theme |
|---|---|---|
| `text`, `notice` | explanation; info, warning, mistake | Prose (headings, lists, links only), Notice |
| `facts` | names and values that cannot be changed here | DescriptionList |
| `metric`, `meter` | a number that lives: running edits, memory for clipboards | Metric, Meter, Sparkline |
| `chart` | course or comparison, up to 5 series of 500 points | LineChart, BarChart, Heatmap |
| `log` | events of the plugin with time | ActivityTimeline |
| `badge` | state of an object: loaded, for sale, closed | Badge |
| `picture` | PNG or JPEG of the plugin, up to 1 MB; decoded only in the browser | Figure, ImageGallery |
| `map` | areas of a world: regions, plots, worlds' borders. Shapes with name and colour on a grid with coordinates; click leads to the object. Up to 2,000 shapes in the view; the owner is asked for what is visible. The ground as a picture below it is P2 | **missing** (shapes with coordinates); ZoomableCanvas below; PlaceMap brings the list beside it |

**Live values** are asked again every 5 seconds (2 at the least), only while the block is visible and the tab is in front. A page nobody looks at costs nothing.

### 10.8 Freedom to combine

- **Depending on other values:** `when` shows or locks a block: `when: { field: "mode", is: ["paid"] }`, joined with `all`, `any`, `not`. Only comparisons with fields of the same page; no program. A hidden field keeps its value and is not sent.
- **Choices from the plugin:** a field can say that its choices come from the function `options`, with what was typed and named other fields of the page: worlds, then the areas in that world.
- **A block filled on request:** `ask: true` lets the owner answer the content of a block when it is opened, depending on other fields: the preview of a price, the effect of a limit.
- **The plugin hears something:** a `button` or a field with `tell: true` calls the owner (`do`), which may answer with values for fields of the page (as proposals in the bar, not saved), a message, a link, or new blocks for a part of the page. This is how calculators, "suggest a price" or "test the connection" are built.
- **Between pages and plugins:** a page can place a block of another plugin's page by its address: SoulPlots shows the regions of a plot's world without knowing how they are drawn. Rights are those of the other page. If that plugin is missing, the place stays empty.
- **Own words:** the menu entry, its group and symbol (from the list the site has).
- **Limits:** 64 pages for a plugin, 400 blocks and 256 kB for a page, 8 levels deep. Above that a page is named as wrong instead of being drawn slowly, unless the site says that it takes more (architecture 4.6).

### 10.9 How it feels for an author

A settings page from `settings!`, without a further line but the marks:

```rust
Panel::new(load, "souledit")
    .settings("settings", "Settings", &SETTINGS)
    .register()?;
```

A page with contents:

```rust
Panel::new(load, "shop")
    .page(Page::objects("items", "Items")
        .column(Field::item("item", "Item").search().phone())
        .column(Field::number("buy", "Buy").from(0.0).unit("coins").sort().in_row().phone())
        .column(Field::number("sell", "Sell").from(0.0).unit("coins").sort().in_row())
        .group_by("category")                  // side list; dragging moves between them
        .ordered()                             // dragging changes the place
        .file(File::import("prices", &["csv"]).most(1 << 20))
        .source(ShopItems))                    // list, get, apply
    .register()?;
```

### 10.10 Growing

- **A new block is one entry:** its description in the crate, its component in the site's register, its row in the reference. The core of plugin, service and site does not change.
- **The site does not know a block** (older self-hosted site): it shows the block named in `else`, if there is one; otherwise title, help and value as text, not editable, with "needs a newer SoulPanel site". Changes are sent field by field, so a value it does not understand is never touched. Parts it does not know **inside** a value it edits (a new column of a record) are kept and handed back unchanged. **Nothing is lost.**
- **The plugin is older than the site:** the site uses only what the description contains.
- **An unknown option** of a known block is ignored if it only concerns looks. If it limits something ("at most 5"), the owner's check catches it anyway.
- **An unknown mark** counts as `power`; an unknown word in `needs-to-see` or `needs-to-change` as no.
- **A kind of value never changes its meaning;** another one gets a new name.
- **A setting that was renamed or removed** in a new version of the plugin says so; what somebody typed for the old one is moved or listed, not dropped.
- The rules behind this, every pairing of old and new, and how a build is checked against them: architecture 6.

## 11. Real pages built from them

A clickable draft of three of these pages, against a made-up server, is in `site/`: `scripts/site.sh` starts it.

### 11.1 SoulEdit: limits for each group

```text
Limits per group                                           [ Add group ]
┌ default · everybody ──────────────────────────────┐
│ Changed blocks      [ 10,000,000 ]  or [ ] no limit │
│ Brush size          [ 6 ]                           │
│ … 9 more                                            │
└─────────────────────────────────────────────────────┘
┌ builder · right souledit.limit.builder ────────────┐
│ Changed blocks      50,000,000         [take from default] │
│ Brush size          6, from default    [set here]   │
└─────────────────────────────────────────────────────┘
```

Blocks: `cards` for the groups, `number` with a special value, `inherit`, `make` with a rule for names. From `Named<Limits>` of SoulKit this page can come by itself. **Gap found:** comparing groups side by side needs a table with groups as columns; `table-of-values` with inherited cells is taken into the catalog for it (P2).

### 11.2 SoulGuard: a region

List: `table` (name, world, priority, owners, size), search by name, filter by world, owner, flag; `tree` for parents as a second view. Detail: `flags` with `three-way`, `mc-text`, `choices`, `number`; `people` for owners and members; `area` with `map`; `number` for the priority; `choice` with search for the parent.

Marks: `console-command-*` and everything that changes permissions: `power`. `build`, `pvp` in the region `__global__`: `careful`. **Gaps found:** a flag can hold for a group of people only (members, owners): each entry of `flags` needs an optional second field. Overlaps ("who decides here") are a `do` that answers with a text, as `/soulguard why` does.

### 11.3 SoulPlots: a plot

List of plots with area, owner, members, since when; filter by area and owner. Detail: `facts` (id, merged with, claimed, rating), `people` ×3 (trusted, added, denied), `flags`, `text` for the name, `position` for the home with "where I stand", `map` with the neighbours. Buttons: clear, delete (type the id), merge, unlink, move, copy, with `progress` found again after a restart; `file` for a schematic. **Gap found:** merging wants a choice by direction on the map; until P2 a `choice` of four directions.

### 11.4 SoulWorlds: the worlds

`cards` or `table`: name, alias, loaded, players, size, group of inventories. Detail: properties as `inherit` rows, game rules as `flags`, spawn as `position`. New world by `steps`: kind, generator and seed, properties, summary; then `progress`. Delete: `careful`, type the name; the deleted ones as a list with "bring back". Groups of inventories: moving worlds between groups by `KanbanBoard`. SoulWorlds has no code yet, so it can be built with the contract from the beginning.

### 11.5 A shop that is not ours

Items as a `table` with order, categories at the side, prices changed in the row or for many at once ("+10 %" is a `do` with a field that answers new prices as unsaved changes), import of a price list with preview, `rules` for who may buy, an `item-grid` for the menu, `chart` of sales, `secret` for a web address of a payment service, `commands` after a purchase: `list` of texts, marked `power`. **Gaps found:** money with fixed decimals: `number` gets `decimals`. An item with name, lore and enchantments: a detail page behind `item`, P2.

### 11.6 What cannot be built

Drawing freely, a painter for pixel art, a node editor for quests, a 3D view, a player for sounds, tables with formulas. Each of them is a program of its own; section 13 is about them.

## 12. Files

### 12.1 Into the server

A block `import` names the kinds (`schem`, `csv`, `yml`, `png`), the largest size, one or several.

1. The browser shows name and size and checks both.
2. The server checks the right `import`, the limits, and asks the plugin whether it would take the file.
3. The file comes in pieces of 64 kB, each numbered. A lost connection goes on at the last piece both have, for 10 minutes. Progress, pause, cancel (UploadList).
4. **SoulPanel hands each piece to the plugin that owns the data. It has no folder for files.** The plugin (SoulKit's helper) writes them into its own temporary folder under a name of its own.
5. When it is complete, checksums are compared, then the plugin **reads** the file and answers a preview: "38 × 20 × 41 blocks, 3 command blocks", "212 prices, 4 unknown items, 30 change".
6. The person confirms. Only now something changes, with all rules of section 8.

Cancelled, not confirmed within an hour, or the server stopped: the plugin's helper deletes what has come.

### 12.2 Out of the server

`export`: the plugin gives the pieces, the browser puts them together. Schematics, a list as CSV, regions. Whoever has the file has every value in it, so it takes the right `export` and those to see all of the page.

**All settings of a plugin** as one text without secrets, which can be imported on another server as ordinary changes with a comparison first. SoulPanel makes it from the pages, so a plugin has nothing to do for it. Pages of objects are in it only if the plugin says that they are settings, too; what players have made is not.

### 12.3 Every file is hostile

| Danger | What stops it |
|---|---|
| Names with paths, hidden or reserved names | the name is a text to show. Under which name something is kept decides the plugin; SoulKit's helper offers a cleaned one or refuses |
| Size | 32 MB for a file (setting), the page's own limit, one import at a time for each session, 500 MB a day; the hosted service passes on 100 MB for a room (15.2) |
| Archives that unpack to gigabytes | not unpacked by the panel; the helper reads them with a bound for bytes, entries and depth, nothing is written to paths from the archive |
| Contents that do more than they seem: command blocks, minecarts with commands, signs with clicks | the plugin decides and names them in the preview; SoulEdit's rules for schematics from the web apply |
| Pictures | go to the plugin like other files. The site shows only PNG and JPEG, checked by the first bytes, never SVG |
| Somebody without the right | `import` is asked for the page and again for each piece |

Restoring regions or whole settings from a file is `careful`; anything in it that is `power` is asked for in the game.

## 13. Views a plugin brings itself

Some want more than blocks: a quest editor, a drawing board. **Three ways, weighed:**

| | Freedom | Danger |
|---|---|---|
| **a) Never.** Blocks only | what section 10 has | none new |
| **b) In an isolated frame.** The plugin's web code runs in a frame of no origin (`sandbox`, without the site's storage, no network, no key). It gets only the values of its own block and can hand back new values for its fields, which land in the bar like typed ones | nearly everything | it can **look like** the site inside its frame and ask for things; it can waste the computer's time; browser holes; and the promise "the site delivers no foreign script" gets an exception. Closing the known ways out (navigation, WebRTC) has to be tried in each browser **[A]** |
| **c) Free code in the page** | everything | such code has the key and all rights of the person. **Ruled out** |

**Recommendation: (a) for the first version, (b) later (P3),** switched off, allowed by the server owner for single plugins (`frames.allowed`, only in the file), never for sandboxed plugins without a second yes, with a visible border and the plugin's name, and never with `secret`, `private` or `power` values. The block kind `frame` is reserved now, with `else` for sites that do not allow it. Until then a `link` block can lead to a page of the plugin's own, for example through Soul2Web, which does exactly this well.

## 14. Proposals, log, undo

### 14.1 Proposals

Who has `propose` but not `edit` saves a proposal, with a sentence why. Those who could make the change themselves and have `approve` see it on the page *Proposals* and at their next join. They see the old, proposed **and present** values. Yes for all or for single fields; the approver's own rights are checked for each value. If a value has changed since, it is a conflict to decide. A proposal is kept 30 days, at most 100, and 20 of one person: those of guests count for whoever has invited them. One's own cannot be approved (`proposals.own`), nor that of one's inviter by a guest. Secrets cannot be proposed, since a proposal is a file. What becomes of it is told to whoever has proposed it, and stands in the log. Theme: ChangeProposal.

### 14.2 Log

A line for each change, refusal, opened and ended session, question and its answer, invitation: time, person (for guests also the inviter), browser, plugin, page, object, field, old and new value, result. Secrets as "replaced". Long values shortened with their length. In `plugins/soulpanel/log/`, 90 days, at most 50 MB. The line "wanted" is written **before** the plugin is asked, so a crash hides nothing. No function of the panel changes the log. In the browser everybody reads their own lines, and with `soulpanel.log` those of all; what is about a page somebody may not see is not there for them, and where they may not see a value, the line has none.

### 14.3 Undo

`undo` sets the old values again, **as a new change:** rights, versions and questions as always, and if somebody has changed the value since, it is a conflict. Removed objects can come back if the plugin gave the whole object when it was removed (ours do). Work on the ground of a world is undone by the plugin's own means; the page names them. What cannot be undone has no number in the log: a change that has set a secret, and what a plugin has not said enough about. The old values are kept in `undo.jsonl` for `undo.keep-days` (14), 32 MB at most. A change that was taken back can be taken back again.

## 15. The hosted website and self-hosting

### 15.1 On soulshale.org

`https://editor.soulshale.org`, the default of `site.address`: a small service of its own, our container, run by the people of Soulshale beside their website; they set the version. It delivers the page and passes on sealed messages. It has no accounts and stores nothing on a disk. If it is ever taken offline, one changes `site.address`; plugins, files and commands do not notice.

### 15.2 Limits of the service

A room is opened only by a game server; a browser can only join one. The defaults, each an environment variable ([all of them](hosting.md#settings)):

| | Default |
|---|---|
| Rooms opened from one address | 50 at a time, 300 an hour; four times that from a /48 of IPv6; more for listed addresses |
| Rooms altogether | 500 |
| Browsers connected to a room | 8. The game server decides who of them waits (3) and who is in (1): the service cannot tell |
| Life of a room | without a browser 15 minutes, at most 24 hours. The game server opens it again for an invitation: the service cannot tell that either |
| Silence | 90 seconds, then the connection ends |
| Message, speed | 256 kB; 256 kB a second for a room after 4 MB at once, 8 MB a second for all |
| Amount | 100 MB for a room, 5 GB a day for an address, 20 GB for a /48 of IPv6, 50 GB a day for all |

An address is one of IPv4 or a /64 of IPv6. A /48 of IPv6 can be all of one customer, so it is limited on top. Behind a proxy the service takes the visitor's address from a header, only from proxies it was told to trust. A server that calls itself a game server cannot be told from a real one without accounts; the limits make the service useless as a general tunnel. **More than 100 MB of files in one session** therefore need a new room or a service of one's own.

### 15.3 Hosting it oneself

**One container image, one port, no volume, no database:**

A file for Docker Compose brings the certificate along, a second one is for machines with a web server; what is one's own stands in `.env` ([hosting.md](hosting.md)). In SoulPanel's settings stands `site.address = "https://panel.example.org"`. Browsers allow the encryption only on pages with HTTPS or on `localhost` **[A]**, so a certificate is needed for anything else.

**On one's own computer or through an SSH tunnel** `http://localhost:8080` works without a certificate. The same program also comes as a single file without Docker.

**Site and game server need not have the same version:** section 9, last row, and 10.10.

## 16. Data protection

What the service processes, as a base for the privacy page:

| Data | Why | How long |
|---|---|---|
| IP address of browser and game server | the connection, limits | while connected; counters 1 hour, that of the amount 24 hours. In the log only if the operator wants it, then at most 14 days |
| Name of a room (random) | brings both together | while it exists; in the log only its beginning, if the operator has the rooms listed |
| Time and amount of sealed messages | limits | while the room exists; for an address 24 hours |
| Contents: names, settings, regions | **not readable for the service** | passed on; in memory until the other side has them, 30 seconds at most |

[hosting.md](hosting.md#what-is-stored) has the same with the log and proxies. The page `privacy.html` of the website says it to visitors, with who runs the service (`SOULPANEL_OPERATOR`).

No cookies (but one if the operator has set a password, 7.6), no accounts, no analytics, no fonts or scripts from elsewhere. In the browser: light or dark, descriptions of pages (encrypted, one day), what was typed and not saved (encrypted, 30 days), and for each session the key by which it is recognised, which goes with the end of the session, at the latest 30 days after its last use, the next time a link is opened. At most 32 keys are kept: links nobody has confirmed go first, then the oldest. On the game server: the log (14.2) with names of those who changed something, guests' names, browser and time; the server's owner is responsible for it, the documentation says so.

## 17. Settings

`plugins/soulpanel/config.toml`; each is explained and checked there. Numbers carry their unit in the name, as in all our plugins. Those with a • are there; [the reference](reference.md) has them as they are, the others come with what they are for.

| Setting | Default | |
|---|---|---|
| `site.address` • | `https://editor.soulshale.org`, the hosted site | where page and service are |
| `site.token` • | none | secret; for a website that is not open to everybody (7.6) |
| `site.enabled` • | `true` | off: no connection outwards, the plugin rests |
| `site.certificates` • | none | a file with certificates of one's own |
| `links.valid-minutes` • | 10 | |
| `sessions.most`, `.per-person` • | 8, 2 | a new link replaces one the same person has not used yet, and at their limit a session whose page is closed |
| `sessions.idle-minutes`, `.most-hours` • | 30, 8 | |
| `sessions.after-leaving-minutes` • | 30 | pages can be read, nothing changed (6.9). 0: ends with leaving |
| `sessions.look-seconds` • | 10 | open pages are read again, for plugins that do not tell of changes |
| `sessions.survive-restart` • | `true` | not if the roles are others by then |
| `rights.operators` • | `"admin"` | role of operators; `"none"` |
| `rights.operator-level` • | 4 | from which level on operators have it, 1 to 4 |
| `confirm.power` • | `"self"` | `"other"`, `"console"` |
| `confirm.valid-minutes` • | 5 | |
| `marks.power`, `marks.locked` • | `[]` | patterns such as `"shop.settings.*"`, made stricter |
| `plugins.off` • | `[]` | plugins whose pages are not offered |
| `guests.enabled`, `.most`, `.valid-days`, `.wait-hours` • | `true`, 20, 7, 24 | guests do not count for `sessions.most` |
| `guests.standing` | `false` | P3 |
| `proposals.most`, `.keep-days`, `.own` • | 100, 30, `false` | 20 of one person at most, with those of their guests |
| `files.enabled`, `.most-mb`, `.per-day-mb` • | `true`, 32, 500 | one file, and all of everybody in 24 hours, in both directions |
| `limits.saves-a-minute` • | 30 | for each session |
| `log.days`, `.size-mb` • | 90, 50 | |
| `log.values`, `.also-console` • | `true`, `false` | |
| `undo.keep-days` • | 14 | 0: never |
| `frames.allowed` | `[]` | P3 |
| `messages.saves` • | `true` | one line in the game after a save |
| `[messages]`, `[colors]` • | as in all our plugins | |
| `commands.extra-names`, `[api]` | the same | |

Which of them can be changed in the browser: `messages`, `colors`, `sessions.idle-minutes` and the like; everything about rights, site, marks and guests only in the file (6.8).

## 18. Speed and cost

The website stays fast however many plugins there are. The rule behind everything below: **nothing is sent that nobody is looking at.** The message format follows from this section (architecture 4 and 5).

### 18.1 What is loaded when

| Moment | What goes to the browser |
|---|---|
| The page opens | the frame of the site: menu, start page, simple fields. No plugin data |
| After the code | **the short list:** for each plugin its name, symbol, pages and what this person may do there, and a hash for each page. About 150 bytes a plugin |
| A page is opened | its description, unless the browser has it with this hash; at the same time its values, or the first 100 rows |
| A page needs a heavy block (map, chart, code editor, item grid) | the program for this block, once |
| A row, a tab, a folded section is opened | what is in it |
| Something changes | the changed fields only, never the page again |

Never at the start: values, descriptions, lists of things of the game (blocks, items). Those lists come when a field that needs them is opened, once for each version of the server.

### 18.2 Descriptions are kept in the browser, encrypted

A description changes only with the plugin's version, the language or the person's rights, so it is kept with its hash and not sent again within the session. **For this session alone:** which descriptions a browser has already would let game servers find out together that it is the same. **Not in clear:** it would tell anybody at that computer which plugins a server runs and how they are set up. It is sealed with a key the game server hands out after the code and the browser never stores. Without an open session the kept data are noise. At most 20 MB, one day, and *Forget this browser* removes everything. Values are never kept.

### 18.3 Tables

Pages, search, sorting and filters run at the owner (8.8). The browser holds the rows it shows, and at most five pages around them; only visible rows are drawn. A search waits 200 ms after the last key and replaces the one before. Changes of other people come as single rows.

### 18.4 A slow plugin stays alone

| Question | Time limit | Then |
|---|---|---|
| "Which pages do you have?" | 1 s, all plugins asked side by side | the list appears without it, "Shop does not answer yet"; it is added when it comes |
| Description, values, rows | 5 s | notice in its page with "try again" |
| Check of a save | 10 s | refused as "no answer", nothing sent to any plugin |
| Saving | 30 s | unknown (8.4) |

At most two questions run at a plugin at the same time. Leaving a page drops what has not been asked yet. Menu, other pages and their saves never wait for it.

### 18.5 Search over everything

One field finds plugins, pages and settings by name, key and explanation, without the browser loading them. The **game server** searches: with the first search it collects the texts of all descriptions beside the tick (about 1 MB for 100 plugins with 50 settings each **[A]**, at most 8 MB) and forgets them with the last session. Only what the person may see is found. Contents such as regions are not searched silently in every plugin; the result offers "search *spawn* in Regions".

### 18.6 The website

- Files with their hash in the name, kept for a year by the browser; only the small entry page is asked for anew.
- Heavy blocks are files of their own. No script, font or picture from elsewhere.
- Only the styles of components that are used (the whole theme would be about 90 kB compressed [R]).

### 18.7 The game server and the way between

- **Nothing on the tick:** descriptions, lists, search, sealing and compressing run on the session's thread. Functions for the panel must not wait for a tick to read; SoulKit's part reads the state the plugin keeps in memory, and the test kit fails a function that needs more than 5 ms for a page of 100 rows. **A foreign plugin that is not concurrent is locked while it answers [R],** and its events wait; so it is asked one thing at a time, and the reference says how to avoid it.
- **Bounds for each session:** 4 MB of memory, 256 kB waiting to be sent (then nothing more is asked), 20 questions a second with bursts of 60, 1 MB a second.
- **Compressed before sealing,** each message by itself, for descriptions, values and rows. Compression can betray contents by their length if a stranger's text and a secret stand in the same message and the stranger can try often. Secrets are never sent to the browser, so the rows hold none. What the browser sends (it may hold a new password) is not compressed, and padded to steps of 256 bytes.

### 18.8 Goals

Measured by the trial (T9), with **100 plugins** of 5 pages and 50 settings each and **a table of 10,000 rows**. *Phone*: 1.6 Mbit/s, 150 ms there and back, a processor four times slower than the desktop. *Desktop*: 50 Mbit/s, 30 ms. All values are **[A]** until then. Measured for the website: architecture 11, T9.

| | | Desktop | Phone |
|---|---|---|---|
| **G1** | First visit: from the click until the code is shown | 1 s | 3 s |
| **G2** | From the typed code until the start page can be used | 0.3 s | 1 s |
| **G3** | A plugin's page, first time | 0.3 s | 1 s |
| **G4** | The same page again, description kept | 0.2 s | 0.6 s |
| **G5** | Table of 10,000 rows: first page, search, sorting | 0.3 s | 0.8 s |
| **G6** | Typing and scrolling | no wait above 50 ms | 100 ms |

| | Bytes, compressed | |
|---|---|---|
| **G7** | Site until the start page, without the font | 180 kB |
| **G8** | Short list with 100 plugins | 15 kB |
| **G9** | Description of a page with 50 settings; its values | 8 kB; 2 kB |
| **G10** | 100 rows with 6 columns | 10 kB |
| **G11** | One changed value | below 512 bytes |

| | Cost | |
|---|---|---|
| **G12** | Without a session | no thread, no connection, no timer; below 1 MB; nothing measurable in the tick |
| **G13** | With a session | below 4 MB, one thread; **0 ms in the tick** for our own plugins while pages are opened and searched |
| **G14** | 100 out of 50,000 regions, searched and sorted | below 50 ms at the owner, beside the tick |
| **G15** | The service | below 64 kB a room (measured: 14 kB); at most 512 MB with every limit reached (measured: 255 MB, without what the system keeps) |
| **G16** | For authors | settings page below 10 lines besides the marks, a page with contents below 100 |
| **G17** | Reach | every page works with the keyboard alone and at 360 px width |

A test in the quick check holds G7 to G11 (sizes do not vary); the times are measured before each release.

## 19. Steps, and what is left out

| Step | Holds |
|---|---|
| **P0 Trial** | the risky parts, thrown away or kept: architecture 11 |
| **P1 First version** | sections 4 to 9; fields, lists, tables, detail pages, actions, steps, order by dragging and moving between groups; import and export; roles, guests, proposals, log, undo; pages of SoulEdit, SoulGuard and SoulPlots, SoulWorlds as soon as it exists; hosted and self-hosted |
| **P2** | map with ground, areas by dragging, item grid, trees by dragging, item details, comparing groups, daily check of the delivered site |
| **P3** | isolated frames, own things for players, standing guests, translator for Soul2Web, pages for Soulshale's own settings (once their interface for it is there, after beta 40) |

**Left out for good:** writing files of other plugins; a console or file browser (hosting panels do it, and it would undo all of section 6); accounts and passwords; a list of servers on the website; permissions of the permission plugin unless it offers pages itself (LuckPerms has its own editor, which works unchanged).

## 20. Licence

Apache-2.0 like our other plugins. LuckPerms, bytebin and bytesocks are MIT, Soul2Web and the theme Apache-2.0 [R]. We take over no code or texts of LuckPerms or Soul2Web; their names appear only in comparisons. The theme is used as published; its notices go into the container.

## 21. Assumptions

| | Confirmed by |
|---|---|
| The browsers' own cryptography works together with ours through a proxy | trial T1 |
| It is available only with HTTPS or on `localhost`, in all three browser families | T1 |
| People understand the code and do not find it a nuisance | T8 |
| Versions from the content are enough; nobody needs "changed and changed back" | T4 |
| `/panel` is used by others; `/spanel` is free | looking through plugin directories before the release |
| The marks are kept right by authors | the default is `power`; the reference gives examples |
| 100 rows a page and asking at the owner are fast enough for 50,000 regions | T7 |
| The times and sizes of 18.8 can be reached | T9 |
| A frame can be closed off in every browser | a trial before P3 |

## 22. Sources

Read on 2026-12-25.

- [LP1] LuckPerms wiki, Web Editor: https://luckperms.net/wiki/Web-Editor
- [LP2] LuckPerms wiki, Web Editor Technical Details: https://luckperms.net/wiki/Web-Editor-Technical-Details
- [LP3] LuckPerms wiki, Self hosting the web interfaces: https://luckperms.net/wiki/Self-hosting-the-web-interfaces
- [S2W] Soul2Web, README and `docs/` (CONNECT, PROTOCOL, SECURITY, SETUP, DESIGN): https://github.com/megapanelcloud/soul2web
- Licences of LuckPerms, LuckPermsWeb, bytebin, bytesocks: as GitHub names them for the repositories; their code was not opened
- Theme: https://github.com/hthoene/slop2gether-theme, catalog, `AGENTS.md`, `UX.md`
- Soulshale: `docs/plugins-calls.md`, `plugins-commands.md`, `plugins-providers.md`, `plugins.md`, `tunnel.md`
- Ours: SoulKit `docs/tools.md`, `docs/architecture.md` 4 and 13, `config/`; SoulGuard, SoulPlots `docs/api.md`, `docs/architecture.md`; SoulWorlds' and SoulMCP's plans
