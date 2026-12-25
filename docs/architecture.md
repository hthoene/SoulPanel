# SoulPanel: architecture plan

Basis: the [behaviour specification](specification.md) of SoulPanel ("the specification"). State: 2026-12-25; Soulshale `dev` at `65939923e`, SoulKit `a892447`. Code and documentation were read; **nothing has been built or tried,** except the protocol between browser and game server (PA1, section 3), the service (PA4, section 9.1) and the frame of the website (PA6, section 9.2).

| Mark | Meaning |
|---|---|
| **[R]** | read, not tried |
| **[A]** | assumption or calculated |
| **P1** … | steps, specification 19 |
| **T1** … | questions of the trial, section 11 |
| **PA1** … | work packages, section 12 |
| **SL1** … | wishes to Soulshale, section 13 |

## Contents

0. The plan in ten sentences
1. Alternatives for the whole
2. Repositories and crates
3. The connection and its encryption
4. The interface `<plugin id>:panel`
5. Messages between browser and game server
6. How the interface grows without breaking
7. The plugin SoulPanel
8. What goes into SoulKit
9. Service and website
10. What exists in our plugins, and what is missing
11. The trial
12. Work packages
13. Gaps in Soulshale
14. What is shared with SoulMCP
15. Tests
16. Risks

---

## 0. The plan in ten sentences

1. A native plugin opens an outgoing WebSocket to a small service; the browser joins the same room; both seal their messages so that the service reads nothing.
2. A plugin takes part by offering `<plugin id>:panel` over `soulshale.interop`: `describe`, `page`, `read`, `list`, `apply`, `order` and a few more.
3. The plugin that owns a value is the only one that changes and saves it; SoulPanel has no code that opens another plugin's file.
4. Each value has a version made from its content; a change names it, and an outdated one is a conflict.
5. `apply` answers "in force" at once, and `order` says when it is on the disk.
6. SoulPanel checks rights, the plugin checks values; the browser decides nothing.
7. SoulKit makes pages, versions, answers and tests from `settings!` and from three functions for contents.
8. The website draws descriptions with slop2gether-theme; a new block is one file there and one entry in the crate.
9. Everything is asked for only when somebody looks at it; descriptions are kept in the browser, sealed.
10. A trial with SoulEdit's settings, SoulGuard's regions, one WASM and one Java plugin decides before anything is built broadly, and the interface stays a draft until they all have used it.

## 1. Alternatives for the whole

| | For | Against | |
|---|---|---|---|
| **Outgoing connection through a small service, sealed from end to end** | no port, no certificate, works at any host | a service has to run; whoever delivers the page could change it | **chosen**; Soulshale advises the same |
| Web server in the game server, as Soul2Web | nobody in between | port, proxy, certificate | exists already; as a further way in (P3): SoulPanel's page as a page of Soul2Web |
| Uploading data to a store and fetching it again, as LuckPerms' first way | simple service | data lie around, no live answers, conflicts come late | no |
| Soulshale's tunnel relay | exists | passes only connections that begin like Minecraft; Soulshale advises against it | no |
| The plugins as websites of their own | total freedom | every author builds login, rights, conflicts | no |

## 2. Repositories and crates

```mermaid
flowchart TD
    subgraph R1["Repository SoulPanel"]
        plugin["soulpanel (cdylib)<br/>calls of Soulshale, commands"] --> core["soulpanel-core<br/>sessions, rights, saves, log"]
        plugin --> link["soulpanel-link<br/>outgoing connection"]
        core --> wire["soulpanel-wire<br/>messages, sealing"]
        link --> wire
        service["soulpanel-service<br/>rooms, files of the site"]
        site["site/ (TypeScript, React)<br/>slop2gether-theme"]
    end
    subgraph R2["Repository SoulKit"]
        api["soulkit-api::panel<br/>the interface as types, test kit"]
        srv["soulkit-server::panel<br/>pages, versions, answers"] --> api
        cfg["soulkit::config<br/>shape and marks of settings"]
        srv --> cfg
    end
    plugin --> api
    ours["SoulEdit, SoulGuard, SoulPlots, SoulWorlds"] --> srv
    others["other plugins"] --> api
```

**One repository `SoulPanel`** for plugin, service and site: they speak one protocol and are tested together. The interface for plugins lives in **SoulKit** (`docs/panel.md`, like `docs/tools.md`), because it does not belong to SoulPanel; the crate needs no other. The service uses only the envelope of `soulpanel-wire` (`relay`); the service cannot open what is inside.

| Crate | Holds | Knows Soulshale |
|---|---|---|
| `soulpanel-wire` | link, key exchange, sealing, frames, the envelope for the service, who may come in; test vectors for the site | no |
| `soulpanel-core` | sessions, scope, roles, the decision of specification 6.3, questions, saves over several plugins, proposals, log, undo, search. Testable without a server | no |
| `soulpanel-link` | WebSocket client, reconnecting | no |
| `soulpanel` | plugin: commands, permissions, calls to other plugins | yes |
| `soulpanel-service` | a program | no |

Outside crates: `tungstenite` (WebSocket, MIT/Apache-2.0, without an async runtime), `rustls` with `ring` and `rustls-native-certs` as in SoulEdit; `ring` does the sealing as well, so there is no second cryptography. The service uses `tokio` and `hyper`: it is no plugin. Its side of the WebSocket is its own (`frames.rs`), because memory has to be counted while a message is still coming; `tungstenite` is the other side in its tests.

SoulPanel is only native: a sandboxed plugin has no outgoing network [R]. WASM plugins take part through interop.

## 3. The connection and its encryption

**[protocol.md](protocol.md) describes it exactly;** here is only what the rest of the plan needs, and why it is so.

### 3.1 The link

`https://<site>/1/#1<room><secret><server key>`: version, 16 bytes that name the room, 16 bytes of secret, 16 bytes of the checksum of the server's key for this session. 65 letters. The part behind `#` is not sent to a server by browsers; the page removes it from the address first and keeps it in `sessionStorage`, so that reloading the tab goes on. Once a browser is in, it is worth nothing without that browser's key.

### 3.2 Key exchange

Both sides make a key for the connection. The server signs with the key the link names, the browser with its lasting one, and the secret goes into the derived keys: TLS 1.3 with a pre-shared key and certificates on both sides, with one fixed choice. All parts are in browsers and in `ring`: ECDH and ECDSA on P-256, HKDF and SHA-256, AES-256-GCM.

- **Signatures instead of a lasting key for ECDH** (Noise `NKpsk2`, the first plan): `ring` makes ECDH keys for one use only, so a key that serves several browsers and survives a restart would have needed a second library for cryptography. What is protected is the same.
- **The browser greets first, then the server sends the code.** Only the greeting tells whether the browser is known; and nobody without the secret can take a waiting place.
- One key for each direction, a running number as nonce that is counted and not sent; new keys with every connection. A message that does not open ends the connection.
- **The browser's lasting key** is made so that scripts cannot read it out (`extractable: false`) and lies in IndexedDB. It says "the same browser as before", never more: a link is needed as well. Where a browser keeps nothing, a code is needed after each reload.
- P-256 and not X25519, because every browser has had it for many years; X25519 came to the last of them in 2025.
- **It is a protocol of our own, though made of known parts.** It is written down with test vectors before the service is built, read by Soulshale, and part of the security review (PA13).

### 3.3 Room and resuming

The first message of each side names the room, not the address, so that no proxy logs it. **The room's name is made from the token** that opens it, so the service has nothing to remember to know its owner, and a room that is gone is opened again under the same name: a restart may take longer than the 60 seconds a room waits, and the service itself may restart. For `survive-restart` SoulPanel keeps token, secret, own key and the browser's public key in `sessions.toml` (readable for the server's user only), deleted 10 minutes after the start at the latest.

## 4. The interface `<plugin id>:panel`

Draft 0. Encoding, refusals, orders as in SoulKit's architecture 13. **`describe` is open, all other functions are restricted.**

### 4.1 Functions

| Function | Request | Answer |
|---|---|---|
| `describe` | `languages`, `can` | `version`, `can`, `pages`: id, title, symbol, group, kind, hash, verbs, marks; `text` |
| `page` | `page`, `language` | the blocks (4.2) |
| `read` | `page`, `object?`, `fields?` | `values` (4.3), `next?` |
| `list` | `page`, `after?` or `from?`, `count`, `search?`, `where?`, `sort?`, `only?` | `rows`, `next?`, `total?`, `state` |
| `options` | `page`, `path`, `text`, `with?` (other fields) | up to 50 words with names |
| `check` | as `apply` | the same answer, nothing happens |
| `apply` | `id`, `changes`, `asked?` | 4.4 |
| `order` | `id`, `cancel?` | `share?`, `text?`, `end?`, `answer?`: as in `docs/tools.md` 1.1 |
| `do` | `id`, `page`, `object?`, `button`, `fields?` | values for fields, `text`, `link`, `blocks`, or an order |
| `file` | `id`, `step`: `begin`, `piece`, `end`, `get`, `drop` | `next` (which piece is wanted), `preview` |

Only `describe`, `page`, `read` and `apply` are needed for a settings page. Event: `<plugin id>:panel-changed` with `page`, `object?`, `fields?`, `by?`; it has fields, so Java hears it, and is only built while somebody listens.

Each request has `_by`: `name`, `player?` (UUID), `kind` (`player`, `console`, `guest`, `agent`), `for?` (who has invited or agreed). As with `:tools`, any plugin can write it; only the caller the server names is certain.

### 4.2 Blocks

```text
{ id, kind, title?, help?, mark?, when?, else?, state?, …of this kind }
field: + { path, shape, default?, counts: now | reload | restart, from-above?, tell? }
```

`path` alone names a field: the key in the file, for ever. A second name beside it, as first planned, would only be one more thing to keep.

`shape` says what a value may be, apart from the block that edits it: `yes-no`, `whole {from,to}`, `decimal {from,to,decimals}`, `text {least,most}`, `word {words}`, `list {of,most}`, `record {fields}`, `map {names,of,most}`, `player`, `world`, `position`, `area`, `id {registry}`, `color {bold}`, `checked`. `secret` is no shape but stands beside one, so that a new password can still be checked for its length. So SoulPanel can check a value whose block it does not know, and a site can show it. `checked` means that only the owner knows, as with a formula or a list of permissions: the page shows the value as the text of the file, whatever its type, and asks the owner with `check`. **No patterns for texts:** a pattern from a plugin could keep the browser busy for minutes, so the owner checks letters. `none: <value>` beside the shape is the value that means "none".

### 4.3 Values

```text
values: { "<path>": { value, version, stored?, counts?, from?, state? } }
```

| Field | Says |
|---|---|
| `value` | what is live; missing with `secret`, then `set: true or false` |
| `version` | up to 32 letters, understood only by the owner. SoulKit: 12 bytes of SHA-256 over the canonical CBOR of the value; "not there" is a version, too: `none`, so a value that is missing in an answer needs no words |
| `stored`, `counts` | what the file has, if it differs, and when it counts |
| `from` | `default`, `above`, or nothing: set here |
| `state` | `saving`, `not-saved` with a text |

**Why the content and not a counter:** a counter has to be kept for each value, is lost with a restart, and does not see edits by hand. The price is that "changed and changed back" is not noticed, which does no harm. An owner with real counters may use them; nobody else looks inside.

### 4.4 `apply`

```text
changes: [ { page, object?, set?: { "<path>": { value, version } }, unset?: { "<path>": version },
             add?/take?: { "<path>": [ … ] },
             make?: { "<path>": value }, remove?: version, move?: { from, group, behind } } ]
```

| Answer | |
|---|---|
| `{ done: [ { page, object?, versions, before, counts } ], saved: true }` | in force and on the disk |
| `{ done: …, saved: false }` | in force; `order` with the same `id` says when it is on the disk (`end: done`) or why not (`text`, no `end`: it goes on trying) |
| `{ order }` | takes longer: work on the ground |
| `{ refused: "conflict", at: [ { change, path, value, version, by? } ] }` | nothing changed |
| `{ refused: "invalid", at: [ { change, path, text } ] }` | nothing changed |
| `{ refused: "file" / "limit" / "busy" / "stopping" / "off" / "not-found", text }` | nothing changed |
| `{ ask: "confirm", text }` | nothing changed; the plugin wants a person's yes for this value. Repeated with `asked` |

**`move` names where the object was and what it goes behind, not a version.** With one version for the whole order two people could not sort at the same time, although they mostly move different things. It is a conflict only if the object is no longer in `from`.

Rules for the owner, all taken over by SoulKit: look for the `id` among the last 1,024; compare versions; check everything; change everything in one step; answer; write; report. `before` holds the old values for log and undo.

**What the caller does after `Unclear` or no answer:** never the same again; `order` with the `id`, and if that is `not-found`, `read` and compare.

### 4.5 Rust, WASM, Java

Rust: SoulKit builds everything (section 8). WASM: the same source, the grant `/wasm grant <caller> …` is not needed, since SoulPanel as a native plugin may call restricted functions [R]; the WASM side answers one call at a time. Java: `PluginApis` of the Open Bukkit Layer offers the functions; the reference has a complete example for a settings page. A Java plugin without a helper has to make versions itself; a counter for each value or the value as text is enough.

## 5. Messages between browser and game server

### 5.1 Form

CBOR, the same encoding as between plugins, so nothing is converted on the game server and large whole numbers stay exact. A frame: kind (question, answer, news, greeting), packed or not, whether more follows, question number, body. Up to 256 KiB sealed; more is divided, up to 1 MiB for a whole body. Files travel as many questions.

### 5.2 Questions

Every message with its fields: [messages.md](messages.md). In short:

| Browser asks | Goes to |
|---|---|
| `start` | short list: answers of all `describe`, reduced to what the person may see |
| `page {plugin, page, object?, have: hash}` | description if the hash differs, and values and first rows in the same answer. All objects of a page share one description |
| `leave` | nobody looks at that page any more, so its news stop |
| `list`, `options`, `check`, `save`, `do`, `file` | the owner, after rights and limits |
| `saved {id}` | what became of a save whose answer was lost |
| `find {text}` | search in SoulPanel (specification 18.5) |
| `drop {question}` | an answer nobody wants any more |
| `proposals`, `log`, `undo`, `work` | SoulPanel |

News from the server: `changed` (fields with new values, only for open pages), `rows`, `gone`, `work` (steps of a save), `pages` (a plugin has come, gone, changed), `rights`, `asked` (a question waits in the game), `end`.

- **The page description is reduced on the server,** before its hash is made: what somebody may not see is not in it.
- **The hash** is made of the reduced description and the language. The key for the browser's store comes from SoulPanel's own secret, the browser's key and the person; it is sent after the code (specification 18.2).
- A save goes out **once** with a number the browser makes up; after reconnecting it asks for that number. `not-found` means that it never arrived.

### 5.3 What follows from speed

One question for description and values saves a way there and back. Rows are lists by column number without repeated names. Compressing (deflate, which browsers bring along) before sealing, for each message alone, only from server to browser.

### 5.4 Versions of site and plugin

SoulPanel's protocol has a version of its own. The service delivers every main version it knows under its own path (`/1/`); the link leads to the one the plugin speaks. A hosted site therefore serves old plugins on; a self-hosted old site with a newer plugin works with the smaller set (section 6).

## 6. How the interface grows without breaking

The same promise as Soulshale's plugin ABI 1 and our `docs/tools.md` 1.x. It holds for `<plugin id>:panel` **and** for the messages of section 5.

### 6.1 Rules

| | Rule | Checked by |
|---|---|---|
| **R1** | Within 1.x only additions. Nothing is removed, renamed, or gets another meaning, unit or default | comparing the description of the interface with that of the last release (`scripts/interface-lock`): only new lines are allowed |
| **R2** | What may be missing never becomes needed; what always comes never becomes missing | the same comparison |
| **R3** | A new field in a **request** goes only to somebody who has named the ability for it in `can`. A new field in an answer is always allowed | the sender takes the set as a parameter; a test sends with each smaller set |
| **R4** | Unknown fields in an answer or description are passed over, and **kept and handed back** where they are part of a value | tests with random added fields |
| **R5** | Unknown words (kind of block, mark, state, reason, verb) have a fixed meaning each: see 6.3 | a test for each place where words stand |
| **R6** | An identifier is for ever: page, field, button, word. Shown names may change any time | list of identifiers of each plugin in its repository, compared in the check |
| **R7** | A 2.0 would be a second interface, `<plugin id>:panel` in version 2 beside 1, which `soulshale.interop` allows [R]. SoulPanel reads both, for at least two years | |

R3 differs from our other interfaces, where an unknown field in a request is refused. That stays the safety net: if somebody sends one anyway, the call is refused before anything happens, not half understood.

### 6.2 Three sides, updated apart

Each side names its version and what it can do: `can: ["base-1", "file-1", "move-1", "map-1", …]`. Short names, never taken back. **The smaller common set counts.** SoulPanel stands in the middle: it knows both sets and hides from each what the other cannot do.

| Plugin | SoulPanel | Site | What happens |
|---|---|---|---|
| old | new | new | the page looks as it did; new abilities are not offered for this plugin |
| new | old | new | SoulPanel passes on descriptions it does not fully know, **including the unknown parts**; a new kind of request (a new function) it cannot make, so blocks that need it name their `else` |
| new | new | old (self-hosted) | unknown blocks fall back; missing abilities switch their buttons off with a hint |
| old | old | new (hosted) | the site is delivered in the plugin's main version and uses the old set |
| new | old | old | as the two rows above together |
| old | new | old | the oldest set; everything of the first release works |
| old | old | old; new | nothing changes; the same as "old, old, new" |

**Rights never depend on it:** a verb or mark SoulPanel does not know counts as `power` and is refused where it cannot be asked about.

### 6.3 Unknown things

| Unknown | Meaning |
|---|---|
| kind of block | show its `else` (a chain of up to 8 simpler blocks); without one a plain `field` if it has a path and a shape, or a `section` if it has blocks; otherwise title, help, value as text, not editable, "needs a newer site" |
| property of a block | passed over; the owner checks values in any case |
| shape of a value | its `else`; without one shown as text, not editable, not checked by SoulPanel, never sent back |
| mark, class | `power` |
| verb | not allowed |
| `counts` | "it is not known when this counts" |
| reason of a refusal | the refusal with its text |
| state | the text that comes with it |
| symbol | a neutral one |
| kind of news | passed over; the next question gets the truth |
| language | English |

An unknown thing is never an error, and never resets a value.

### 6.4 Values of a plugin over time

- **The identifier is the key in the file** (`travel.delay-seconds`), the title can change.
- **Renamed:** the new description has `was: ["old.key"]`. A typed change, a proposal, an undo, a role and a mark of the server's owner that name the old one are read as the new one.
- **Removed:** `gone: { "old.key": "why" }`, from the same lines as `gone { … }` in `settings!`. Proposals and typed values are listed with the reason, not dropped silently.
- **Other rule** (smaller range): a present value outside is shown with a hint and stays until somebody changes it; the plugin already said at its start what it does with it.
- **Tables renewed as a whole** (`renewed` in `settings!`): `was` for each former key comes from `Former`.
- **Pages** and buttons the same way, so links between plugins and rights in permission plugins go on working. A right on an old name counts for the new one as long as `was` names it.

### 6.5 Tried on paper: three later functions

| Invented, for 1.4 | How it is added | Old plugin, new site | New plugin, old site or old SoulPanel |
|---|---|---|---|
| **A block "calendar"** for opening hours | new kind `calendar` with shape `list {of: record}` and `else: records` | nothing | draws an editable list of records with times; loses nothing |
| **Live chat below a page**: the plugin sends lines at any time | ability `stream-1`, function `follow`, news `line` | the site sees no `stream-1` and offers nothing | old SoulPanel does not name `stream-1`: the block's `else` is a `log` that is asked every 5 seconds; old site: the news kind is unknown and passed over, the `log` works |
| **Approval by two people** for a value | new mark `power-2` | nothing | unknown mark counts as `power`: one question instead of two. **Not as strict as the author wants;** so a mark that must not be weakened is sent as `mark: "locked", mark-2: "power-2"`: old sides lock it, new ones ask twice |

The third case shows a rule worth writing down (**R8**): whatever makes something **stricter** must name an older word that is at least as strict; what is new for convenience names a simpler one.

### 6.6 Before 1.0

- Until then the interface is version `0.<n>`, marked as a draft in `docs/panel.md`; SoulPanel reads only the `0.<n>` it was built with, and says so.
- **1.0 comes when all of these have used it on a real server:** SoulEdit (settings), SoulGuard (contents, conflicts, file by hand), SoulPlots (long work), one Java plugin and one WASM plugin not written by the author of the interface; when the test kit has been passed by all of them; when a site one version older and one newer have been tried; and when the paper trial of 6.5 has been repeated with what was learnt.
- Still marked as a draft **after** 1.0, each behind its own ability, until used twice: `item-grid`, areas by dragging, `frame`, `own`, `stream`.

### 6.7 Checked for good

`tests/recorded/<version>/` holds messages of every published version: descriptions, requests, answers, news, from our plugins and from both foreign ones. They are never changed or deleted. A build fails if it cannot read one, reads something else out of it, or gives back a value with a lost part. The same files are read by the plugin (Rust) and the site (TypeScript). In the check every release also runs once with the site of 1.0 and once with a plugin of 1.0.

## 7. The plugin SoulPanel

### 7.1 Threads

| Thread | Exists | Does |
|---|---|---|
| Session, one for each | while a room is open | connection, sealing, rights, questions to plugins, search |
| Helpers, up to 4 for all | when needed, end after 30 s | calls that wait for a slow plugin, so that one never holds up another |
| Log | with the first session | writes lines |

On a tick only: commands, the question in the chat, the event about permissions. Calls go through `call_from_thread` [R] with time limits of our own; what runs into them is left to end by itself, and its plugin gets no second question until then.

### 7.2 A save

```mermaid
sequenceDiagram
    participant B as Browser
    participant P as SoulPanel
    participant G as SoulGuard
    participant L as SoulPlots
    B->>P: save 7f3a: changes in two plugins
    P->>P: session, rights, marks, shapes, limits, log "wanted"
    par
        P->>G: check
    and
        P->>L: check
    end
    P->>P: gives power? question in the game
    P->>P: rights once more
    P->>G: apply
    G-->>P: done, saved: false
    P-->>B: SoulGuard: in force, being saved
    P->>L: apply
    L-->>P: refused: busy
    P-->>B: SoulPlots: refused, with the reason
    P->>G: order 7f3a
    G-->>P: end: done
    P-->>B: SoulGuard: saved, log
```

Open saves stand in `open.jsonl` until their end is known. At the start SoulPanel reads what they wanted, compares through `read`, and closes them in the log.

### 7.3 Rights

- For each session a table: the nodes of all pages, asked with `permission_states` (up to 4,096 nodes in one call [R]) from the plugin down to the pages; those of single fields when a page is opened. Nodes are made from the *description*, not from what the browser says.
- The event for changed permissions (an empty node means "any" [R]) makes the table anew; a save asks the nodes it needs directly.
- **Ceiling:** the table at the start is kept as bits; every later one is joined with it by "and".
- Guests: their role, joined with a table of the inviter. If the inviter is offline: the table from when they left, by the rule of the specification 6.9.
- Operators: level from `Player::state` in the world of the player [R], taken at the command and renewed with the event for a changed level; for somebody who has left, the remembered level and `OfflinePlayer::is_op` [R].
- Reasons ("who says no") are kept beside the answer, for `/soulpanel test` and the hint in the page.

### 7.4 Files

`config.toml`, `roles.toml`, `guests.toml`, `proposals/`, `log/`, `undo.jsonl`, `sessions.toml`, `open.jsonl`, `secret.key` (makes the keys for the browser's store). All in SoulPanel's own folder. **There is no function in the code that takes a path from a plugin or a browser**, and a lint forbids `std::fs` outside one module.

## 8. What goes into SoulKit

| Part | Now [R] | New |
|---|---|---|
| `soulkit::config::Rule` | reads and writes a value; what is allowed is known only inside | `shape()` with an answer for each rule we have; a rule of a plugin without one is `Shape::Checked`: shown as the text in the file, checked by `read`. Not `text`, since such a rule can want a number or a list. **Done (PA2)** |
| `settings!` | name, type, default, rule, explanation | optional behind a rule and a semicolon, `=> Whole(-1, 9); restart unit "MB"`: `secret`, `mark(power)`, `restart`, `reload`, `title "…"`, `unit "…"`, `none(-1)`. `secret` and `mark` are independent: a secret can be locked. **Done (PA2)**; `gone` and `renewed` are used for 6.4 |
| `Entry`, `Part` | text of the present value for the file | the same with shape and marks, for page and reference; restart also appears in the generated reference and above the setting in the file. `Entry::value` is for the file and has a secret; a page takes `Entry::shown`. **Done (PA2)** |
| `Current::change` | writes the file, then sets the live state; keeps comments; refuses a file somebody changes just now | `Current::compare()`: which values in the file differ from the live ones, for "not loaded yet". **Done (PA2).** `Current::apply(changes)`: path and value instead of a closure, versions, all or nothing. **In PA3:** a version is made of the CBOR of a value and lives in `soulkit-server`, `soulkit` knows neither; so `soulkit` gets the step under the lock, with a check the caller passes in, and `soulkit-server` compares the versions there |
| `Current` and restart | a value counts at once for whoever asks | keeps "live" and "stored" apart for settings marked `restart`; `waiting()` names them without touching the file, and `reload` tells them. **Done (PA2)** |
| `Named` | sections with free names over a base | `make`, `remove`, `from: above` |
| `soulkit-api::panel` | | types, `describe` by builder, checks of 6.1, `Reader` for SoulPanel and SoulMCP |
| `soulkit-server::panel` | | `Settings` page from `Current`; `Objects` trait (`list`, `get`, `apply`); numbers of orders; the two answers with `Soon`; files (temporary folder, names, limits); event |
| `Soon` | saves some time after a change | tells when something asked for is on the disk (`after(id)`), and "now" for a waiting person |
| `soulkit-api::panel::testing` | | the test kit (specification 8.9) |

```rust
pub trait Objects: Send + Sync + 'static {
    type Object: Record;                      // record! gives fields and shapes
    fn list(&self, ask: &Ask) -> Found;       // beside the tick, from the state in memory
    fn get(&self, id: &str) -> Option<Self::Object>;
    fn apply(&self, step: &mut Step<Self::Object>) -> Result<(), Refused>;  // all or nothing
}
```

`Step` holds old and wanted state; versions were compared **under the same lock** in which `apply` runs, so nothing can slip between comparing and changing. An author cannot answer "saved": only `Soon` or the writing itself does.

## 9. Service and website

### 9.1 Service

**Built (PA4); [hosting.md](hosting.md) describes how it is run.** One program with one thread: files of the site from its own memory, `/ws` for rooms, `/healthz`, `/version.json`. Everything is set by environment variables with defaults. Not root, no volume, a read-only file system is enough, the image holds nothing but the program; amd64 only so far. TLS is the proxy's. Headers: `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' blob: data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`, `Referrer-Policy: no-referrer`, `nosniff`. The theme needs no inline styles (tried in Chromium). Logs: start and stop, once a minute the counts of limits reached; never rooms, never addresses of pages, addresses of visitors only if set.

- **`rooms.rs` decides, and knows neither connections nor a clock;** `line.rs` holds what waits for one connection, `budget.rs` what waits for all. Whoever sends to a slow reader is read no further, so nothing piles up.
- **The operator** has a file, read at the start and after a signal: block an address, end a room, switch a main version off. No port, no password.
- **Trust:** the visitor's address comes from a header only if a listed proxy sends it; pages of other origins may not connect.

Image `ghcr.io/hthoene/soulpanel`, tagged with version; a release publishes checksums of all files of the site. `connect-src 'self'` ties page and service together on purpose: a link cannot lead the hosted page to a foreign service.

### 9.2 Website

TypeScript with React and `@slop2gether/react`, built with esbuild; no router or state library. Parts: connection and sealing (`src/wire`; WebCrypto and unpacking work beside the page by themselves, so no worker is needed), store of open pages and unsaved changes, frame, **registers of fields and blocks** (`src/fields/register.ts`, `src/blocks/register.ts`: one file and one line for each kind; reading, drawing, showing as text, checking and joining stand together), heavy blocks as files of their own, fetched while the code is shown.

**Built (PA6):** all of this with settings, objects, tables, an order by hand, a map, summary, conflicts, refusals and the search. The game server is made up (`src/demo/`), but speaks the real protocol, in the browser for trying out and in Node for tests.

- **Unsaved changes** are kept sealed in IndexedDB after each change and come back after reloading, or with the next link of the same person in the same browser. **Secrets are not kept,** not even sealed: the browser asks before the page is closed instead.
- **`check` is not used yet:** the owner checks when saving, and rules that can be told (range, length, words) are checked while typing.

**Missing in the theme, built by us and offered to it:** row with origin of a value (`inherit`), preview for texts of the game, choice of block or item with properties, item grid, map of areas, dragging in trees, number with special value, position. Position and duration are put together from parts that exist.

| Screen | Components |
|---|---|
| Frame | AppShell, SideNavigation, CommandPalette (search), StatusBar, SyncSummary (connection) |
| Code | PageLayout, CopyButton, Notice |
| Start | PageHeader, Card, ActivityTimeline (last changes), Badge |
| Settings | SettingRow, FormGroup, Accordion, TableOfContents, FormSaveBar |
| Table and object | DataTable, FilterEditor, ActiveFilters, SelectionActions, Pagination, Breadcrumbs, Tabs |
| Summary before saving | ChangeProposal (read-only), Notice |
| Conflict | ConflictReview |
| Proposals, log | ChangeProposal, ActivityTimeline, VersionHistory |

The theme is at 0.1.0 and three days old: a fixed version, updates as packages of their own.

## 10. What exists in our plugins, and what is missing

| Plugin | There [R] | Missing for the contract | Package |
|---|---|---|---|
| **SoulKit** | `config::change` replaces only what differs and leaves a file alone that somebody edits just now; `Current::change` checks by the rules first | `Current::apply` with versions, news when saved; shapes, marks, comparing and "restart" are there | PA3 |
| **SoulEdit** | `Current<Settings>`, limits as `Named` | marks of the section `inventory` and titles (the other marks, and that `engine` and the memory for clipboards wait for a restart, come with PA2); `State::reload` also renews limits of clipboards, so a change must take the same way | PA8 |
| **SoulGuard**, settings | layers for each world; `AT_START` names `op-permissions`; reload swaps in everything at once | no way to change a setting but the file; settings of worlds as objects with `from: above`; marks | PA9 |
| **SoulGuard**, regions | `regions.change`: all or nothing, up to 1,000, refusal with `index`; `regions.list` in pages; event `soulguard:region-fields` with `by`; edits of `regions.yml` by hand become `regions.conflict.yml` instead of being overwritten | **no version: two people overwrite each other without notice**; the refusal does not name the field; answers before the file is written, and nobody is told when it is or that it failed; no search by name, no filter by flag, no sorting; the file's conflict is said only on the console; shape and mark for each flag, `console-command-*` as `power` | PA9 |
| **SoulPlots**, plots | `plot.change`: all or nothing, `differs`; `plot.work` with a number that survives a crash, end told only when on the disk: **the model for long work**; `plots.list` in pages | no version for flags and owner; change follows into the file half a second later without word; no search by name, no sorting; only one plot at a time | PA10 |
| **SoulPlots**, areas | `/plot setup`, `/plot area`; `/plot reload` names what waits for a restart (`waiting_for_restart`) | no function for settings of areas; the list of what waits is there only as text after a reload | PA10 |
| **SoulWorlds** | plan only: `world.change`, `world.work`, one entry for each property, files written through `Soon` | plan with versions, "saved" and shapes from the beginning; nothing to change | PA11 |
| **SoulMCP** | keys, rights, log | its keys and rights stay out of the panel; only a page with harmless settings and the state | PA14 |

These are gaps for other callers of the interfaces as well. `regions.change` and `plot.change` therefore get an optional `versions` in a new minor version, instead of a second way only for the panel; the functions of `:panel` call the same code.

## 11. The trial

Thrown away or kept, but small: SoulPanel with one session, no roles but operators, a service without limits, five field blocks, one table, SoulEdit's settings (all by themselves) and SoulGuard's regions (list, flags, members), and a copy of the example `shop` as WASM and Java.

| | Question | Answered yes if |
|---|---|---|
| **T1** | Do the browsers' cryptography and `ring` understand each other, behind Caddy and nginx, in Chrome, Firefox and Safari, with the strict policy? | exchange, reload, restart of the game server work; the service's records hold nothing readable |
| **T2** | Is a leaked link worthless? | second browser, wrong code, link after use, two at once: no message with content |
| **T3** | Do settings pages come by themselves? | SoulEdit's page with fewer than 10 lines besides the marks |
| **T4** | Does the contract hold? | server killed (`kill -9`) at every point of a save, 50 times; file edited by hand; two browsers; full disk; plugin reloaded: never "saved" without being on the disk, never lost without a notice |
| **T5** | Can the browser raise its own rights? | a changed site sends forbidden requests, other fields, other plugins, a power change without a question: all refused |
| **T6** | Can WASM and Java take part? | `shop` in both, by somebody who only had the documentation |
| **T7** | Large tables | 50,000 regions: goal G14, tick unchanged |
| **T8** | Do people cope? | two people who have not seen it before, without explanation: open, change three things, solve a conflict; also on a phone |
| **T9** | Speed | goals G1 to G13 with 100 made-up plugins and 10,000 rows, on a throttled phone profile |

T1, T2 and T4 come first: if one of them fails, the plan changes.

## 12. Work packages

```mermaid
flowchart LR
    PA1 --> PA4 --> PA5 --> PA7
    PA2 --> PA3 --> PA7
    PA1 --> PA6 --> PA7
    PA7["PA7 trial"] --> D{"T1 to T9"}
    D --> PA8 & PA9 & PA10 & PA12 & PA15 & PA16
    PA8 & PA9 & PA10 & PA12 & PA15 & PA16 --> PA13["PA13 review, launch"]
    PA13 --> PA17 & PA18 & PA19
```

| Package | Holds | Needs |
|---|---|---|
| **PA1** Protocol | `soulpanel-wire`, frames, key exchange, test vectors, the page about protocol and limits for Soulshale to read | |
| **PA2** SoulKit: shapes | `Rule::shape`, marks and `restart` in `settings!`, comparing file and live, reference; marks of SoulEdit's settings as the proof | |
| **PA3** SoulKit: panel | `docs/panel.md` as draft, `Current::apply` with versions, `soulkit-api::panel`, `soulkit-server::panel`, `Soon::after`, test kit, `interface-lock` | PA2 |
| **PA4** Service: built | rooms, limits, headers, container | PA1; **Soulshale has read the protocol** |
| **PA5** Plugin | repository, sessions, link, code, saves over several plugins, `open.jsonl`, commands | PA1, PA4 |
| **PA6** Site: frame | connection, sealed store, menu, five fields, table, save bar, conflict | PA1 |
| **PA7** Trial | section 11; report with yes or no | PA3, PA5, PA6 |
| **PA8** SoulEdit | marks of the section `inventory` and titles, settings, limits for each group | PA7 |
| **PA9** SoulGuard | versions in `regions.change`, "saved", search; settings of server and worlds; regions, flags, members | PA7 |
| **PA10** SoulPlots | versions in `plot.change`, search; plots, works, areas | PA7 |
| **PA11** SoulWorlds | together with its own packages | PA7, SoulWorlds |
| **PA12** Rights | roles, `only`, guests, questions, proposals, log, undo, `test`; the whole table of specification 6 and 7 as tests | PA7 |
| **PA15** Site: catalog | all blocks of P1, each with example and states; keyboard and phone; German | PA7 |
| **PA16** Files | pieces, helper, preview, export | PA7 |
| **PA13** Launch | **security review by somebody who did not write it** (recommended before the public launch), privacy page with the table of specification 16, documentation, self-hosting package, recorded messages of 1.0 | all of P1 |
| **PA14** SoulMCP | reads `<id>:panel` for its settings functions | PA3 |
| **PA17** P2 | map, item grid, trees, comparing groups, daily check of the delivered site | PA13 |
| **PA18** P3 | frames, own things, standing guests, Soul2Web both ways | PA13 |
| **PA19** Soulshale's settings | page for the server itself | SL1 |

After the trial six people can work side by side. SoulEdit, SoulGuard and SoulPlots keep precedence; PA9 and PA10 begin with the versions, which are useful without SoulPanel, too.

## 13. Gaps in Soulshale

None stops the work.

| | Missing | Needed for | Weight |
|---|---|---|---|
| **SL1** | settings and schedule of the server as data | a page for the server. Best as `soulshale:panel` in the same form | middle |
| **SL2** | whether a permission provider answers for a player who is offline, or cannot tell. Today both are "not set" (`UNDEFINED`) [R] | rights of somebody who has just left the game; Soul2Web has the same problem | low; we remember the last answers |
| **SL3** | a call that is given up after a time of our choice; today 30 s | slow plugins (specification 18.4) | low; helpers wait instead |

**SL2, proposal:** `permission_states` with a flag `known`, which adds the answer `UNKNOWN` if the provider does not know the player; providers that do not say anything count as today.

## 14. What is shared with SoulMCP

| | Shared | How |
|---|---|---|
| **Settings of plugins** | yes | SoulMCP reads `<id>:panel` through `soulkit-api::panel::Reader` for `settings.list`, `.get`, `.set`. So authors describe settings once for people and agents; versions protect against an agent and a person working at once |
| **Description of functions** (`:tools`) | side by side | functions for agents are verbs with texts for a model, pages are for eyes. A button can name a function of `:tools` instead of describing it again (`tool: "price.set"`) |
| **Classes** | mapped | `normal` → change; `careful`, `power`, `secret` → danger; `locked` stays locked; no mark → danger |
| **Rule for entries** (`a.*`, `-a.b`, the more exact wins) | yes | `Rules` of `soulmcp-core::node` moves to SoulKit when PA12 begins |
| **Asking a person in the game** | yes | question with number, time, exact arguments: moves from SoulMCP's gate to `soulkit-server::ask`, if both fit |
| **Log as lines, with limits and blanked secrets** | yes | the same |
| **Rights themselves** | no | agents have keys and no UUID, people have a permission plugin |
| **HTTP server** | no | one listens, the other calls out |

Neither can change the other's keys, rights or marks. An agent cannot open a session of SoulPanel: `/soulpanel` refuses programs as senders.

## 15. Tests

| Where | What |
|---|---|
| `soulpanel-wire` | test vectors in Rust and TypeScript; every byte changed once; repeated, left out and swapped messages; fuzzing |
| `soulpanel-core` | table of the decision (verb × role × permission plugin × mark × kind of person); a session never gains a right, tried with random changes; what is not visible answers exactly like what does not exist |
| `soulkit-api::panel` | test kit against a right and ten deliberately wrong plugins; `interface-lock`; recorded messages (6.7) |
| Service | every limit, foreign header of a proxy, slow clients, the memory for all; with Chromium behind Caddy and nginx (`scripts/check.sh`); 500 rooms under load (`examples/load.rs`) |
| Site | each block in all states, keyboard, 360 px, axe; budgets G7 to G11 |
| On a server | T4 as a script, in parts that run side by side; pairings of 6.2 with the releases kept |

## 16. Risks

| Risk | What we do |
|---|---|
| **The delivered page is changed** | specification 7.4; self-hosting; daily check; said openly |
| Own protocol has a hole | known pattern, few parts, review before launch, version in the link |
| Authors do not take part | nearly free with SoulKit, example in Java, one description for SoulMCP and Soul2Web as well |
| Two systems for the same thing (Soul2Web) | clear difference, translator |
| The interface freezes a mistake | section 6.6: draft until five plugins have used it |
| Marks are wrong | unmarked is `power`; list in the check; the owner can make it stricter |
| The catalog becomes endless | a block comes when a real page needs it; P1 holds what section 11 of the specification uses |
| Slow foreign plugin holds up its own events | one question at a time, time limits, said in the reference |
| The theme is young | fixed version, own blocks stay ours until it takes them |
| Effort beside the other plugins | trial first; PA2 and the versions of PA9 and PA10 pay off without SoulPanel |
