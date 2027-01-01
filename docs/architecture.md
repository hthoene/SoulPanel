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
10. A trial with SoulEdit's settings, SoulGuard's regions, one WASM and one Java plugin decides before anything is built broadly, and the interface became 1.0 only once they all had used it.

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
- **The browser's key** is another one in each session, so game servers cannot tell together that it is the same browser. It is made so that scripts cannot read it out (`extractable: false`) and lies in IndexedDB. It says "the same browser as before", never more: a link is needed as well. Where a browser keeps nothing, a code is needed after each reload.
- P-256 and not X25519, because every browser has had it for many years; X25519 came to the last of them in 2025.
- **It is a protocol of our own, though made of known parts.** It is written down with test vectors before the service is built, read by Soulshale, and part of the security review (PA13).

### 3.3 Room and resuming

The first message of each side names the room, not the address, so that no proxy logs it. **The room's name is made from the token** that opens it, so the service has nothing to remember to know its owner, and a room that is gone is opened again under the same name: a restart may take longer than the 60 seconds a room waits, and the service itself may restart. For `survive-restart` SoulPanel keeps token, secret, own key and the browser's public key in `sessions.toml` (readable for the server's user only), deleted 10 minutes after the start at the latest.

## 4. The interface `<plugin id>:panel`

Version 1.0. **[`docs/panel.md`](https://github.com/hthoene/SoulKit/blob/main/docs/panel.md) of SoulKit has the exact messages,** complete enough to follow them without SoulKit; here is only what the plan needs, and why it is so. If the two differ, that page counts. The version is the one the plugin offers the interface with; it stands nowhere else, so that nothing can contradict it. **`describe` is open, all other functions are restricted.**

### 4.1 Functions

| Function | Request | Answer |
|---|---|---|
| `describe` | | `can`, `limits`, `pages`: id, title, symbol, group, kind, hash, verbs, mark |
| `page` | `page` | `blocks` (4.2); of a page with objects also `object`, the blocks of one of them, and `removal`, what removing one means |
| `read` | `page`, `object?`, `paths?`, `after?` | `values` (4.3), `version?` of the whole object, `title?`, `help?`, `next?` |
| `list` | `page`, `count?`, `after?`, `skip?` (with the ability `jump-1`), `search?`, `where?`, `sort?`, `paths?` | `rows`, each with `object` and the same `values` as `read`; `next?`, `total?`, `more?` |
| `options` | `page`, `object?`, `path`, `text?`, `with?` (other values), `count?` | words with names |
| `check` | as `apply` | `checked`, or a refusal or question as `apply` would give it; nothing happens |
| `apply` | `id`, `changes`, `asked?` | 4.4 |
| `order` | `id`, `cancel?` | `share?`, `text?`, `end?`, `answer?`, `cancel?`: whether it would stop now; missing: it would not |
| `do` | `id`, `page`, `object?`, `button`, `values?`, `asked?` | as `apply`; `done` holds values, a text, a link or blocks |

Only `describe`, `page`, `read` and `apply` are needed for a settings page, and `order` if something is saved later than it is answered. A function that is there can be used: the list of the interface says so, nobody repeats it. Files in pieces are the functions `import` and `export`, and `file` of `do` (ability `file-1`). Order by dragging (`move {from, group, behind}`: where the object was and what it goes behind, not a version, so that two people can sort at the same time) comes with the first page that needs it, as an addition of the kind 6.1 describes. Event: `<plugin id>:panel-changed` with `page`, `object?`, `paths?`, `by?`; it has fields, so Java hears it, and is only built while somebody listens. Without `paths` anything on the page may be different.

**Every request can have hints:** fields that begin with `_`. Whoever does not know a hint passes over it, so a hint never makes a request narrower or stricter.

| Hint | Says |
|---|---|
| `_by` | who asks: `kind` (`player`, `console`, `guest`, `agent`), `name`, `player?` (UUID), `for?` (who has invited or agreed). As with `:tools`, any plugin can write it; only the caller the server names is certain. Missing or unknown, `kind` counts as `guest` |
| `_can` | what the asking side understands beyond the first version (6.2). **With every request,** not only with `describe`: an owner has several readers, forgets them with a reload, and must not have to remember what each of them can |
| `_language` | the language for texts, also those of refusals; otherwise English. It is the first of the browser's, since the website itself comes in English and the server may have files for others |
| `_limits` | the asking side takes more than everybody has to (4.6) |

### 4.2 Blocks and shapes

```text
block: { id, kind, title?, help?, mark?, needs-to-see?, needs-to-change?, when?, else?, …of this kind }
field: + { path, shape, default?, counts?, unit?, none?, secret?, optional? }
shape: { kind, else?, …of this kind }
```

`shape` says what a value may be, apart from the block that edits it: `yes-no`, `whole {from, to}`, `decimal {from, to, decimals}`, `text {least, most}`, `word {words}`, `list {of, most}`, `record {fields}`, `map {of, most}`, `player`, `world`, `position`, `area`, `id {registry}`, `color {bold}`, `checked`. So SoulPanel can check a value whose block it does not know, and a site can show it: a block of any kind that has `path` and `shape` can be drawn as a plain `field`. `checked` means that only the owner knows, as with a formula or a list of permissions: the page shows the text of the file and asks the owner with `check`. `none: <value>` is the value that means "none". **No patterns for texts:** a pattern from a plugin could keep the browser busy for minutes, so the owner checks letters. `path` alone names a field: the key in the file, for ever.

- **A shape can have an `else`, too:** a simpler shape that every value of it also fits. A side that does not know the new one works with the simpler one, and the owner checks as always.
- **`secret` stands beside a shape,** so that a new password can still be checked for its length, and only at a value with a path of its own. Inside a list, record or map nobody could say later whose secret an entry without one was.
- **What makes something stricter than the marks of the first version** goes into `needs-to-see` or `needs-to-change`: lists of words, each of which the reader has to know. With an unknown word the block is not there, or cannot be changed. In 0.1 there is no such word; the place for them is.
- **A link is always fields,** `{ plugin?, page, object?, block? }`, never one text: names of objects can contain every sign.
- **`when`** is `{field, is}`, `{not}`, `{all}` or `{any}`. A condition nobody knows hides nothing.

### 4.3 Values

```text
values: { "<path>": { value, version, stored?, counts?, from?, state?, set?, long? } }
```

| Field | Says |
|---|---|
| `value` | what is live. Missing with a secret (then `set: true or false`), and if it is too long for the answer (then `long`: its bytes); such a value is shown as what it is, and never sent back |
| `version` | 1 to 64 letters, understood only by the owner; `none` is that of a value that is not there. SoulKit: 12 bytes of SHA-256 over the CBOR of the value |
| `stored`, `counts` | what the file has, if it differs, and when it counts |
| `from` | `default`, `above`, or nothing: set here |
| `state` | `saving`, `not-saved`; `text` says more |

**Why the content and not a counter:** a counter has to be kept for each value, is lost with a restart, and does not see edits by hand. The price is that "changed and changed back" is not noticed, which does no harm. An owner with real counters may use them; nobody else looks inside.

- **If file and live value differ, the version is made of both,** so that whoever has not seen an edit by hand cannot write over it.
- **The version of a secret must not give it away.** A plain checksum of a weak password can be guessed at leisure by whoever reads the page. SoulKit mixes in a random key that lives as long as the plugin runs: after a restart such a change is a conflict once, and nothing is lost.

### 4.4 `apply`

```text
changes: [ { page, object?, set?: { "<path>": { value, version } }, unset?: { "<path>": version },
             add?/take?: { "<path>": [ … ] } }
         | { page, object?, make: { "<path>": value } }
         | { page, object, remove: version } ]
```

An answer to `apply`, `do` or `check` has exactly one of these fields, and that says what it is. If there should be several, the first in this order counts:

| Answer | |
|---|---|
| `refused: "<word>"`, `text`, `at?` | nothing changed. `at` names each place: `change`, `path?`, `text?`, and for a conflict `value`, `version`, `by?` |
| `ask: "confirm"`, `text` | nothing changed; the plugin wants a person's yes. Repeated with `asked` once a person has agreed to exactly this text for exactly this request; after a yes given while it is carried out it is first repeated without, so that a question that has changed meanwhile is asked anew, at most three times. Another word: nothing changed, and it cannot be answered here |
| `order: "<id>"` | takes longer, or was asked on a tick and has to touch files; `order` tells how far it is. `check` on a tick may answer `busy` |
| `done: [ { page, object?, values, before } ]`, `saved` | in force. `saved: false`: `order` with the same `id` says when it is on the disk (`end: "done"`) or why not (`text` without `end`: it goes on trying). Other ends: `unsaved`, in force and nobody tries any more; `refused`; `failed`, a part may have happened |
| `checked: [ … ]` | only from `check`: it would work, and when it would count |
| **none of them** | **as `Unclear`:** it may have happened. Never repeat; ask `order`, or read and compare |

Rules for the owner, all taken over by SoulKit: look whether the `id` is known; compare versions; check everything; change everything in one step; answer; write; report. `before` holds the old values for log and undo, never those of a secret.

**What the caller does after `Unclear` or no answer:** never the same again; `order` with the `id`, and if that is `not-found`, `read` and compare. How many numbers an owner remembers is its own business: a forgotten one is `not-found`, and the versions protect.

### 4.5 Rust, WASM, Java

Rust: SoulKit builds everything (section 8). WASM: the same source, the grant `/wasm grant <caller> …` is not needed, since SoulPanel as a native plugin may call restricted functions [R]; the WASM side answers one call at a time. Java: `PluginApis` of the Open Bukkit Layer offers the functions; the reference has a complete example for a settings page. A Java plugin without a helper has to make versions itself; a counter for each value or the value as text is enough.

### 4.6 Numbers

A number both sides rely on could never be raised without breaking one of them. So there are two kinds:

| | | |
|---|---|---|
| **For ever** | names of pages, buttons, abilities, words, `id`, versions 1 to 64 letters; paths, ids of blocks, objects, places to go on (`next`) up to 256; blocks and shapes at most 8 deep | large enough on purpose: a version can be a UUID or a whole SHA-256 |
| **At least** | everybody takes 64 pages, 400 blocks and 256 KiB for a page, 100 changes and 256 KiB in a request, 100 rows, 50 options | whoever takes more says so: the owner in `limits` of `describe`, the asking side in `_limits`. A number that is not named is the one here |

A chain of `else` has no length of its own: it counts to the levels.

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
| `list`, `options`, `check`, `save`, `do`, `import`, `export` | the owner, after rights and limits |
| `settings {plugin, text?}` | SoulPanel, from all pages of settings of the owner |
| `saved {id}` | what became of a save whose answer was lost |
| `find {text}` | search in SoulPanel (specification 18.5) |
| `drop {question}` | an answer nobody wants any more |
| `proposals`, `log`, `undo`, `work` | SoulPanel |

A session says once, in `start`, what it can (`_can`) and takes (`_limits`), since here both sides remember it; otherwise section 6 holds for these messages as well.

News from the server: `changed` (fields with new values, only for open pages), `rows`, `gone`, `work` (steps of a save), `pages` (a plugin has come, gone, changed), `rights`, `asked` (a question waits in the game), `end`.

- **The page description is reduced on the server,** before its hash is made: what somebody may not see is not in it.
- **The hash** is made of the reduced description and the language. The key for the browser's store comes from SoulPanel's own secret and the person; it is sent after the code (specification 18.2).
- A save goes out **once** with a number the browser makes up; after reconnecting it asks for that number. `not-found` means that it never arrived.

### 5.3 What follows from speed

One question for description and values saves a way there and back. Rows are lists by column number without repeated names. Compressing (deflate, which browsers bring along) before sealing, for each message alone, only from server to browser.

### 5.4 Versions of site and plugin

SoulPanel's protocol has a version of its own. The service delivers every main version it knows under its own path (`/1/`); the link leads to the one the plugin speaks. A hosted site therefore serves old plugins on; a self-hosted old site with a newer plugin works with the smaller set (section 6).

## 6. How the interface grows without breaking

The same promise as Soulshale's plugin ABI 1 and our `docs/tools.md` 1.x. It holds for the **messages** of `<plugin id>:panel`, whoever has written the plugin and in which language, and for those of section 5. SoulKit makes it easy to keep; it is not what keeps it.

### 6.1 Rules

| | Rule | Checked by |
|---|---|---|
| **R1** | Within 1.x only additions. Nothing is removed, renamed, or gets another meaning, unit or default | comparing the description of the interface with that of the last release (`scripts/interface-lock`): only new lines are allowed |
| **R2** | What may be missing never becomes needed; what always comes never becomes missing | the same comparison |
| **R3** | A new field in a **request** goes only to somebody who has named the ability for it in `can`, a new **kind of answer** only to a request whose `_can` names it. A new field in an answer is always allowed | the sender takes the set as a parameter; a test sends with each smaller set |
| **R4** | Unknown fields in an answer or description are passed over, and **kept and handed back** where they are part of a value | tests with random added fields and shapes; SoulPanel compares old and new value and refuses a change that has lost a part |
| **R5** | Unknown words (kind of block, mark, state, reason, verb) have a fixed meaning each: see 6.3 | a test for each place where words stand |
| **R6** | An identifier is for ever: page, path, button, word. Shown names may change any time | list of identifiers of each plugin in its repository, compared in the check |
| **R7** | A 2.0 would be a second interface, `<plugin id>:panel` in version 2 beside 1, which `soulshale.interop` allows [R]. SoulPanel reads both, for at least two years | |
| **R8** | Whatever makes something **stricter** stands where an unknown word means no: in `needs-to-see`, `needs-to-change`, or in a field of a request that has to be understood. What is new for convenience names a simpler one in `else` | the paper trials; a test with unknown words in both lists |
| **R9** | An owner **refuses a request with anything unknown in it** (`refused: "not-understood"` with `field`) before anything happens: a field, a filter, a kind of change. Only hints, `_…`, may be passed over, and so nothing may be a hint that would do harm unread | the test kit sends each request with one unknown thing in each place |
| **R10** | No number becomes smaller, and none that is "for ever" changes (4.6) | the same comparison as R1 |

R3 and R9 belong together: R3 keeps the call from being made, R9 is the net below it. A refusal and not an error, because after an error nobody is sure whether something has happened.

### 6.2 Three sides, updated apart

Each side names what it can do beyond the first version: `can: ["move-1", "file-1", …]`. Short names, never taken back; the version of the interface is only the page its author has read. **The smaller common set counts.** SoulPanel stands in the middle: it knows both sets and hides from each what the other cannot do. In its requests to an owner `_can` holds what SoulPanel **and** the site understand.

| Plugin | SoulPanel | Site | What happens |
|---|---|---|---|
| old | new | new | the page looks as it did; new abilities are not offered for this plugin |
| new | old | new | SoulPanel passes on descriptions it does not fully know, **including the unknown parts**; a new kind of request (a new function) it cannot make, so blocks that need it name their `else` |
| new | new | old (self-hosted) | unknown blocks fall back; missing abilities switch their buttons off with a hint |
| old | old | new (hosted) | the site is delivered in the plugin's main version and uses the old set |
| new | old | old | as the two rows above together |
| old | new | old | the oldest set; everything of the first release works |
| old | old | old; new | nothing changes; the same as "old, old, new" |

**Rights never depend on it:** a verb SoulPanel does not know is refused, a mark counts as `power`, a word in `needs-…` as no.

### 6.3 Unknown things

**In an answer or description,** for whoever reads it:

| Unknown | Meaning |
|---|---|
| kind of block | the first that fits: its `else`, whose missing properties are those of the block itself; with `path` and `shape` a plain `field`; with `blocks` a `section`; otherwise title, help, value as text, not editable, "needs a newer site" |
| property of a block or shape | passed over; the owner checks values in any case |
| shape of a value | its `else`. Without one: shown as text, not editable, not checked by SoulPanel, never part of a change |
| **shape or field within** a list, record or map | that part is shown as text and cannot be edited; its known neighbours can. **It goes back exactly as it came,** with its kind of number, also when entries are moved, copied or removed. If in one save a record with an unknown part goes and a new one without it comes, nobody can tell whether that is a loss: it is refused, and done in two saves. A new entry is only offered if the unknown part has a default or may be missing |
| kind of page | its name, "needs a newer site" |
| mark | `power` |
| word in `needs-to-see` | not there, as without the right |
| word in `needs-to-change` | can be read, not changed |
| verb | not allowed |
| `counts` | "it is not known when this counts" |
| `from`, state | nothing, or the text that comes with it |
| reason of a refusal | the refusal with its text; nothing has changed |
| word behind `ask` | nothing has changed; the text, and that this page cannot answer it |
| **kind of answer** to `apply`, `do` | as `Unclear`: never repeat, ask `order`, or read and compare |
| **kind of answer** to `check` | it is not known; `apply` decides |
| word behind `end` of an order | it is over, a part may have happened: read and compare |
| a value that is missing without `set` or `long` | "not known"; not editable |
| symbol | a neutral one |
| kind of news, field of the event | passed over; the next question gets the truth |
| language | English |

**In a request,** for the owner:

| Unknown | Meaning |
|---|---|
| hint, field of a hint | passed over |
| `_by.kind`, or no `_by` | `guest`, never more |
| word in `_can` | passed over |
| any other field; kind of change; word in `where` or `sort`; path, page, object, button | refused, nothing happens |

An unknown thing is never an error, and never resets a value.

### 6.4 Values of a plugin over time

- **The identifier is the key in the file** (`travel.delay-seconds`), the title can change.
- **Renamed:** the new description has `was: ["old.key"]`. A typed change, a proposal, an undo, a role and a mark of the server's owner that name the old one are read as the new one.
- **Removed:** `gone: { "old.key": "why" }`, from the same lines as `gone { … }` in `settings!`. Proposals and typed values are listed with the reason, not dropped silently.
- **Other rule** (smaller range): a present value outside is shown with a hint and stays until somebody changes it; the plugin already said at its start what it does with it.
- **Tables renewed as a whole** (`renewed` in `settings!`): `was` for each former key comes from `Former`.
- **Pages** and buttons the same way, so links between plugins and rights in permission plugins go on working. A right on an old name counts for the new one as long as `was` names it.

### 6.5 Tried on paper

**First round,** three later functions:

| Invented, for 1.4 | How it is added | Old plugin, new site | New plugin, old site or old SoulPanel |
|---|---|---|---|
| **A block "calendar"** for opening hours | new kind `calendar` with shape `list {of: record}` and `else: records` | nothing | draws an editable list of records with times; loses nothing |
| **Live chat below a page**: the plugin sends lines at any time | ability `stream-1`, function `follow`, news `line` | the site sees no `stream-1` and offers nothing | old SoulPanel does not name `stream-1`: the block's `else` is a `log` that is asked every 5 seconds; old site: the news kind is unknown and passed over, the `log` works |
| **Approval by two people** for a value | `needs-to-change: ["two-people"]` | nothing | the value can be read and not changed, until SoulPanel is new enough to ask twice |

**Second round,** five that were chosen to break the draft, and did:

| Invented | What broke | What was changed | Now |
|---|---|---|---|
| **A new kind of value:** times of the week, as a setting and as one column in a list of records | An old site could only show it, although a list of texts would have done. In the list, changing the name beside it sent the record back without the times, or not at all | `else` in shapes; unknown parts go back as they came, and SoulPanel compares (R4) | old side: a list of texts it can edit, or a part that stays as it is while the neighbours change |
| **A new way to save:** "from Friday on", answered by `planned` instead of `done` | The owner had heard `can` in `describe`, from one of two readers and before its reload, so it could not know who understands `planned`. Nobody had said what an unknown kind of answer means. A field `from-when` that is passed over would have saved at once | `_can` with every request; a new kind of answer only where it names the ability; unknown answers count as `Unclear`; unknown fields are refused (R9) | old plugin: refuses `from-when`, nothing happens; old SoulPanel: never gets `planned` |
| **Two plugins together:** a region and its plot renamed in one step, held by both and then confirmed; and a page that shows a block of another plugin | A link as one text could not be taken apart when a region has `/` in its name. The rest fits: ability `hold-1`, a field `hold` that an old owner refuses, a new kind of answer `held` | links are fields | if one of the two is old, SoulPanel does it one after the other, as today, and says so |
| **A new kind of right:** a moderator may raise a price by a tenth at most; and "only somebody who is in the game may see this" | One mark for each value had no place for it. An unknown mark counts as `power`: less than the author wants for the one who has `power`. `mark-2` beside `mark`, the first idea, needs a third with the next one. In the request, a limit in `_by` would have been passed over | `needs-to-see` and `needs-to-change`, where unknown means no (R8); a hint never makes a request narrower | old SoulPanel: locked or not there, never too open; old owner: refuses a request with a limit it does not know |
| **Much more data:** 20 million lines of a log, a value of 5 MB, a save of 100,000 changes, a page with 5,000 settings | `from: 5000` makes an owner count to 5,000. A value that did not fit was just missing, and a site could have taken it for empty and saved that. 1,024 numbers of orders, 50 options and 3 steps of `else` could never have been raised | only `after`, a place the owner makes; `long` instead of the value; numbers in two kinds, and those that may grow are named by each side (4.6, R10) | more is an addition: `jump-1`, `parts-1` for a save or page in parts, `limits` for the rest |

**Third round** (December 2026, before 1.0), against the text of draft 0.2 and with what the pages of four plugins, files and SoulMCP have taught. The last column says what the text gets; none of it makes a plugin on 0.2 wrong:

| Invented | What broke | What the text gets |
|---|---|---|
| **SoulPanel 1.1 meets a plugin on 1.0** | The server does not find an interface whose second number is lower than the one asked for, and both readers ask with their own. The same way 1.0 would have lost all plugins on 0.2 | Whoever asks looks for 1.0, or 0.2, and reads both. What is there beyond stands in `can` and in the functions, never in the number |
| **A plugin's own word,** a refusal `sold-out`, gets a meaning in 1.3 | Nothing kept the names of plugins apart from later ones | Our names never contain a point, those a plugin adds have one: `shop.sold-out` |
| **A new form of area,** a sphere, in a list | `area` is a text with a grammar; what a form means that nobody can read was not said | The forms of a shape stay, a new one is a new shape. A value that does not fit is shown, can be replaced, and is never sent back |
| **A list that takes 20 seconds** | Nobody had said how long an answer may take | At least 5 seconds, 30 for `apply` and `do`. Longer: `order`, or `busy` |
| **Portuguese as in Brazil** | The form of `_language` was open | A language tag, `pt-BR`; then the language before the `-`, then English |
| **A chart on a page of a plugin** | The site draws many kinds the agreement does not name, and draws `text` with headings and links | The kinds of a panel are its own and can change; whoever uses one names an `else`. The signs in `text` and `notice` are named, and all other texts are shown letter by letter |
| **A secret that counts after a restart** | `counts` belonged to `stored`, which a secret does not have | A secret has `counts` alone |

These fit as they are: a save that takes itself back unless it is confirmed (`keep-1`), renaming an object, a table within an object, one object with more power than the others, secrets within a list, taking back a removal. Two rules for whoever extends the interface came out of them:

- **A new field never changes what those beside it mean.** If it would, it is a new kind with an `else`.
- **What makes an answer stricter goes only to whoever names it in `_can`.** From everybody else the owner holds back what it is about. And `describe` gets no fields in its request, only hints, since abilities are known after it.

**A hint for text with markup and two values that depend on each other,** which others had asked for, are in 0.2 already: `markup` of a text, and the rule that the owner looks at both values as they would be after the change. Hints that say more beforehand are additions.

**Pages for the settings of the server itself,** tried on paper with those of Soulshale, fit as well: locked values, defaults of a profile (`from: above`), values that count from the next start on, secrets, rules over two pages. What can lock people out has the mark `power`.

Not a gap, but worth knowing: **all or nothing ends where a request ends.** A save larger than `limits` allows is several saves, unless both sides have an ability for saving in parts.

### 6.6 What 1.0 stands on

- Until then the interface was version `0.<n>`. Within one `0.<n>` the rules held already, with their tests; what could not be done as an addition raised `<n>`.
- **1.0 came when these were there** (1 January 2027):

| Condition | State |
|---|---|
| Used on a real server by SoulEdit (settings), SoulGuard (contents, conflicts, file by hand) and SoulPlots (long work) | **met,** native and as WASM; SoulWorlds as well |
| The same by one Java plugin and one WASM plugin not written by the author of the interface | **met,** by `examples/shop-wasm`, which was written from the documentation alone; `scripts/trial_shops.py` runs both. One more in Java, with values such as a server has, was written from the final text before 1.0 and tried the same way. Nobody outside this project has done it yet |
| The test kit passed by all of them | **met** |
| A site one version older and one newer tried | **met,** by `scripts/trial_versions.py`: the published website with this plugin, this website with the published plugin, and this SoulPanel with published versions of SoulEdit and SoulGuard. Messages of later versions, which nobody has published yet, are made up in `site/tests/newer.test.ts` |
| The paper trial of 6.5 repeated | **met;** its findings are in the text |
| Recorded messages of all of them, read by plugin and site (6.7) | **met** for both shops and the other plugin in Java. Those of SoulEdit, SoulGuard, SoulPlots and SoulWorlds are read as soon as the SoulKit in use has them |

- **1.0 is 0.2 with additions, and no owner loses pages.** `scripts/interface-lock` compares the two like any later versions. SoulPanel and SoulMCP read 0.2 for as long as there is a 1.x. SoulKit offers 0.2 beside 1.0 until the middle of 2027, since the first SoulPanel reads only 0.2: the server keeps one offer for each first number, and each reader takes the one it knows. So plugins and SoulPanel can be updated in any order. A plugin without SoulKit can do the same.
- Not fixed yet **after** 1.0, each behind its own ability, until used twice: `item-grid`, areas by dragging, `frame`, `own`, `stream`.

### 6.7 Checked for good

`crates/soulkit-api/recorded/panel/<version>/` in SoulKit holds messages of every published version: descriptions, requests, answers, news, from our plugins and from both foreign ones. From 1.0 on each plugin has a folder of its own, and a new one is read without a change here. They are never changed or deleted.

- **SoulKit** reads each into its types and writes it again: nothing may be missing.
- **The plugin (Rust)** takes them from the SoulKit it is built with, so there is no second copy. `src/tests/recorded.rs` of `soulpanel-core` puts a plugin that gives exactly these answers behind a real desk. What the browser is told has to hold all of the description, values, rows and proposals, and how a save, a button or work has ended; a secret stays behind. The changes of the recorded requests have to reach the plugin as they were.
- **The site (TypeScript)** reads what the plugin has made of them: `site/tests/talk/recorded.ts`, in the same check. No kind may be unknown to it, and every value, row, refusal and place of a mistake has to arrive.

Before a release `scripts/trial_versions.py` runs whole sessions with published versions, and each release adds itself to them.

**The Rust types for authors only grow, too:** structures and enums others may read are `#[non_exhaustive]` and made by builders, new methods of traits have defaults. Otherwise a new SoulKit would force every plugin to be rewritten, although its messages still fit.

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

A proposal, a yes to one, and taking something back go the same way: `propose` stops before the log and writes a file instead; the others are a save whose changes were made from what was kept. So there is one place where a plugin is asked to change something, and one where rights are checked for it.

**Who is asked** is found by trying: for each player in the game the change is checked with their rights, as if it were theirs. After their yes it is checked with them once more, and with whoever wants it.

A question that was not answered with yes is kept in the log as well: perhaps somebody else wanted the change.

Open saves stand in `open.jsonl` before anything else is written, and until their end is known. At the start, when a plugin comes back, and every `sessions.look-seconds` while a page is open, SoulPanel asks the plugin for the `order`, or compares through `read` if it does not know it any more, and closes them in the log. "Saved" is written only for what the plugin says is on its disk.

**Undo.** For each part that was saved, `undo.jsonl` gets what it was and what it is, from the values read just before, if their version is the one the change has named, and from what the plugin says it has made. It keeps no versions of values: what counts is whether the present value is the one that was set. Only the version of a new object is kept, since taking it back removes all of it. Nothing is kept if a secret was set, or if a value is unknown.

**Log.** A line has its `places` with the paths of the values, and which of them tell something about people. By that it is decided anew for each reader whether they see the line, and whether its values. A line's id is its day and its place in that file, so the next page is found without an index.

### 7.3 Rights

- For each session a table: the nodes of all pages, asked with `permission_states` (up to 4,096 nodes in one call [R]) from the plugin down to the pages; those of single fields when a page is opened. Nodes are made from the *description*, not from what the browser says.
- The event for changed permissions (an empty node means "any" [R]) makes the table anew; a save asks the nodes it needs directly.
- **Ceiling:** at the opening everything there is, is asked for once. From then on an answer can only become less, and once any right has changed, what was never asked for counts as not allowed on purpose. Roles count as they were at the opening **and** as they are now.
- Guests: their role, joined with a table of the inviter. If the inviter is not in the game: nothing can be changed (specification 6.9).
- Operators: level from `Player::state` in the world of the player [R], taken at the command and renewed with the event for a changed level.
- **Somebody who is not in the game changes nothing.** What the server said last, joined with `OfflinePlayer::is_op` [R], only decides what the page shows. A denial of now takes it away there, too, and a save of it is refused as a missing right. Every other save is refused because they are not in the game, whatever the permission plugin answers (specification 6.9).
- Reasons ("who says no") are kept beside the answer, for `/soulpanel test` and the hint in the page.

### 7.4 Files

`config.toml`, `roles.toml`, `guests.toml`, `proposals/`, `log/`, `undo.jsonl`, `sessions.json`, `open.jsonl`, `secret.key` (makes the keys for the browser's store). All in SoulPanel's own folder. **What SoulPanel says itself** is a key of the language files with its arguments (`Refusal`, `Message`) until it is sent; only `Desk::words` knows the language of the page. A line of the log holds the English text and, under `keys`, the same as keys, so it is read in any language. **There is no function in the code that takes a path from a plugin or a browser**, and a lint forbids `std::fs` outside one module.

**Files on their way (PA16) are not among them.** `soulpanel-core/src/files.rs` holds for each session one that comes in and one that goes out: number, place, size, how far it is, and the mark of its preview. A piece is checked (rights, place in the file, size, amount of the day), handed to the plugin and forgotten, and the next one is taken only then, so there are never more than 64 kB of a file here. The plugin knows a file by a number SoulPanel makes up, since that of a browser could be the one of somebody else. With the end of a session its files are given up; whatever the plugin does not hear it forgets by itself after an hour. `sheet.rs` makes one text of all settings from what the pages say, and compares such a text with what is there.

## 8. What goes into SoulKit

| Part | Now [R] | New |
|---|---|---|
| `soulkit::config::Rule` | reads and writes a value; what is allowed is known only inside | `shape()` with an answer for each rule we have; a rule of a plugin without one is `Shape::Checked`: shown as the text in the file, checked by `read`. Not `text`, since such a rule can want a number or a list. **Done (PA2)** |
| `settings!` | name, type, default, rule, explanation | optional behind a rule and a semicolon, `=> Whole(-1, 9); restart unit "MB"`: `secret`, `mark(power)`, `restart`, `reload`, `title "…"`, `unit "…"`, `none(-1)`. `secret` and `mark` are independent: a secret can be locked. **Done (PA2)**; `gone` and `renewed` are used for 6.4 |
| `Entry`, `Part` | text of the present value for the file | the same with shape and marks, for page and reference; restart also appears in the generated reference and above the setting in the file. `Entry::value` is for the file and has a secret; a page takes `Entry::shown`. **Done (PA2)** |
| `Current::change` | writes the file, then sets the live state; keeps comments; refuses a file somebody changes just now | `Current::compare()`: which values in the file differ from the live ones, for "not loaded yet". **Done (PA2).** `Current::apply(changes)`: path and value instead of a closure, versions, all or nothing. **Done (PA3):** a version is made of the CBOR of a value and lives in `soulkit-server`, `soulkit` knows neither; so `soulkit` gets the step under the lock, with a check the caller passes in, and `soulkit-server` compares the versions there |
| `Current` and restart | a value counts at once for whoever asks | keeps "live" and "stored" apart for settings marked `restart`; `waiting()` names them without touching the file, and `reload` tells them. **Done (PA2)** |
| `Named` | sections with free names over a base | `make`, `remove`, `from: above`: with the plugins that need them (PA8, PA9) |
| `soulkit-api::panel` | | types, `describe` by builder, checks of 6.1, `Reader` for SoulPanel and SoulMCP. **Done (PA3)** |
| `soulkit-server::panel` | | `Settings` page from `Current`; `Objects` trait (`list`, `get`, `apply`); numbers of orders; the two answers with `Soon`; event. **Done (PA3).** `Import`, `Export`, `Plan`, `Bounds`, `plain_name` for `Settings` and `Table`, and `Files` for a plugin that answers by hand: temporary folder, names, limits, bounded unpacking. **Done (PA16)** |
| `Soon` | saves some time after a change | tells when something asked for is on the disk (`after`), and `hurry` for a waiting person. **Done (PA3)** |
| `soulkit-api::panel::testing` | | the test kit (specification 8.9), `Trial`; also for a plugin in Java or any other language. **Done (PA3)** |

```rust
pub trait Objects: Send + Sync + 'static {
    type Object: Fields + Clone;              // record! gives fields and shapes
    fn list(&self, ask: &Ask) -> Found<Self::Object>;  // beside the tick, from the state in memory
    fn get(&self, id: &str) -> Option<Self::Object>;
    fn apply(&self, step: &mut Step<Self::Object>) -> Result<(), No>;  // all or nothing; No: refused, or a question
    fn saving(&self) -> &Soon;                // writes the state
}
```

`Step` holds the wanted changes. The author takes the own lock and lets `step.compare(…)` look at the present objects; only then does `step.take()` hand out what to put or remove, so nobody can forget to compare, and nothing can slip in between. For `check` it hands out nothing. An author cannot answer "saved": only `Soon` or the writing itself does.

## 9. Service and website

### 9.1 Service

**Built (PA4); [hosting.md](hosting.md) describes how it is run.** One program with one thread: files of the site from its own memory, `/ws` for rooms, `/healthz`, `/version.json`. Everything is set by environment variables with defaults. Not root, no volume, a read-only file system is enough, the image holds nothing but the program, for amd64 and arm64. TLS is the proxy's. Headers: `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' blob: data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`, `Referrer-Policy: no-referrer`, `nosniff`. The theme needs no inline styles (tried in Chromium). Logs: start and stop, once a minute the counts of limits reached; never rooms, never addresses of pages, addresses of visitors only if set.

- **`rooms.rs` decides, and knows neither connections nor a clock;** `line.rs` holds what waits for one connection, `budget.rs` what waits for all. Whoever sends to a slow reader is read no further, so nothing piles up.
- **The operator** has a file, read at the start and after a signal: block an address, end a room, switch a main version off. No port, no password. (That for browsers, `guard.rs`, gives nobody power over the service.)
- **Trust:** the visitor's address comes from a header only if a listed proxy sends it; pages of other origins may not connect.

Image `ghcr.io/hthoene/soulpanel`, tagged with the version, which is never replaced, and the main version, which `docker compose up -d --pull always` follows. `scripts/image.sh` builds and pushes it; the workflow *Docker* tries both Compose files with it before, and for the tag of a release publishes exactly what it has tried, with a build attestation of GitHub for its digest; a release publishes checksums of all files of the site. `connect-src 'self'` ties page and service together on purpose: a link cannot lead the hosted page to a foreign service.

### 9.2 Website

TypeScript with React and `@slop2gether/react`, built with esbuild; no router or state library. Parts: connection and sealing (`src/wire`; WebCrypto and unpacking work beside the page by themselves, so no worker is needed), store of open pages and unsaved changes, frame, **registers of fields and blocks** (`src/fields/register.ts`, `src/blocks/register.ts`: one file and one line for each kind; reading, drawing, showing as text, checking and joining stand together), heavy blocks as files of their own, fetched while the code is shown.

**Built (PA6):** all of this with settings, objects, tables, an order by hand, a map, summary, conflicts, refusals and the search. The game server is made up (`src/demo/`), but speaks the real protocol, in the browser for trying out and in Node for tests.

- **Unsaved changes** are kept sealed in IndexedDB after each change and come back after reloading, or with the next link of the same person in the same browser. **Secrets are not kept,** not even sealed: the browser asks before the page is closed instead.
- **The door comes first** (`src/main.ts`): the connection begins before React is there, and what lies behind the code (`src/inside.tsx` and its styles) is fetched while the person types it. Of a long page the first rows are drawn at once and the others in the pictures after it (`src/parts/draw-later.ts`), so that nothing has a guessed height once somebody can press it; The columns of a table keep the widths its first rows gave them (`src/parts/still-columns.ts`). A font that is not there when the first page is drawn is left out until the page is opened again (`src/font.ts`); the screens before a session always do without it. `tests/speed/steady.ts` checks that pages hold still, also with a late font.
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
| **SoulKit** | everything of section 8 for settings and objects | files, settings with free names made and removed from a page | PA8, PA9, PA16 |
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

**Answers so far,** from `scripts/safety.py` with the real plugin, service, server (beta 39), player and browsers. It repeats all of it; a name such as `kills` runs one part.

| | Answer | Tried |
|---|---|---|
| **T1** | **yes**, but for a restart of the game server | Chromium, Firefox 162 and WebKit 27 (Playwright's, on Linux), each behind Caddy 2.11 and nginx 1.22 with TLS: code, save, reload, service killed and back, also during a reload. No complaint of the policy, and another server is refused. In the memory of the service and in all logs are neither values nor code nor the secret of a link, only the room. A stop of the game server ends the session, and the page says so; after a crash it says that the connection is lost and what to do. What was typed is there with the new link |
| **T2** | **yes** | the same link in a second browser before, during and after the use; three waiting and a fourth; three wrong codes; the code typed by another player; questions before the code, bytes nobody sealed, 25 strangers in a row. They heard `code` and `end`, never more |
| **T4** | **yes** | killed before, in the middle of and after every write, sync, rename and removal of two saves over two plugins (114 points) and at 10 random moments; full disk for a plugin and for SoulPanel's log; file changed by hand; 20 times two saves at once and 20 times a command meanwhile; plugin and SoulPanel switched off during a save; objects made and removed. The full disk is a library that refuses writes, since a container may not mount one |
| **T5** | **yes** | a client without rules: other fields, pages, plugins, versions, kinds and messages, the secret by reading, sorting and filtering, the same save twice, power beside harmless changes, too long to be seen, or with a yes of its own; a permission plugin that forbids a value, page, plugin, power or the whole panel, before and during a session and while the game asks, with and without telling the server; a session for one page; the player leaves |

Not covered: Safari on a real Apple device, a real full file system, and power failures, where a disk may lose what it has confirmed.

**T9, the website: yes** (Chromium, the real build with the strict policy, the made-up game server with 100 plugins and 10,000 rows; `scripts/speed.sh`). Times are the middle of three rounds on a busy machine, with 45 to 80 programs waiting for 16 threads. Waits (G6) are the longest task in time of the processor, four times as much for the phone, since on the clock they show the load of the machine.

| | Desktop | Phone | Goal | |
|---|---|---|---|---|
| **G1** the code | 0.50 s | 1.8 s | 1 s; 3 s | yes |
| **G2** the start page | 0.16 s | line and processor together 0.74 to 1.02 s, middle 0.80 s; least on the clock 0.63 s (27 December 2026) | 0.3 s; 1 s | yes, on the phone with little to spare |
| **G3** a page of 50 settings | 0.22 s | 0.72 s | 0.3 s; 1 s | yes |
| **G4** the same again, after a reload | 0.17 s | 0.38 to 0.67 s; line and processor together 0.46 s | 0.2 s; 0.6 s | yes, on the phone with little to spare |
| **G5** table: first page, sorted, searched | 0.14, 0.13, 0.06 s | 0.35, 0.29, 0.07 s | 0.3 s; 0.8 s | yes |
| **G6** typing; scrolling | 34 ms; 0 ms | 81 ms; 31 ms | 50 ms; 100 ms | yes |
| **G7** until the start page | 156 kB, of it 85 kB until the code | | 180 kB | yes |
| **G8** list of 100 plugins | 1.3 kB | | 15 kB | yes |
| **G9** description of 50 settings; values | 1.1 kB; 0.6 kB | | 8 kB; 2 kB | yes |
| **G10** 100 rows | 2.3 kB | | 10 kB | yes |
| **G11** one changed value | 155 bytes | | 512 bytes | yes |
| **G17** keyboard alone; 360 px | every page and flow, light and dark, in Chromium, Firefox and WebKit | | | yes |

G2 on the phone was measured anew with 30 to 110 programs waiting, in turns with the version before it (1.03 to 2.03 s). What goes on and what waits for a decision is asked before the start page itself, so that everything above the plugins is known with it: the page is drawn once and nothing moves. `tests/speed/steady.ts` holds that.

G8 to G10 are of made-up texts, which repeat themselves and so become smaller than real ones. Not tried: dragging rows by touch in Firefox and WebKit (the buttons for it work), and real phones.

**As built:** sessions go on after a restart of the service and of the game server. For that `sessions.json` holds the keys of each session with its browser and what is known of the rights; only the user of the server can read it. Until the person is back in the game nothing can be changed. Open pages are read again every `sessions.look-seconds`: an event of another plugin can only be subscribed to in `load` by its whole name, so those of plugins that are loaded later are not heard.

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
| **PA3** SoulKit: panel, done | `docs/panel.md`, `Current::apply` with versions, `soulkit-api::panel`, `soulkit-server::panel`, `Soon::after`, test kit, `interface-lock` | PA2 |
| **PA4** Service: built | rooms, limits, headers, container | PA1; **Soulshale has read the protocol** |
| **PA5** Plugin | repository, sessions, link, code, saves over several plugins, `open.jsonl`, commands | PA1, PA4 |
| **PA6** Site: frame | connection, sealed store, menu, five fields, table, save bar, conflict | PA1 |
| **PA7** Trial | section 11; report with yes or no | PA3, PA5, PA6 |
| **PA8** SoulEdit | marks of the section `inventory` and titles, settings, limits for each group | PA7 |
| **PA9** SoulGuard | versions in `regions.change`, "saved", search; settings of server and worlds; regions, flags, members | PA7 |
| **PA10** SoulPlots | versions in `plot.change`, search; plots, works, areas | PA7 |
| **PA11** SoulWorlds | together with its own packages | PA7, SoulWorlds |
| **PA12** Rights | roles, `only`, guests, questions, proposals, log, undo, `test`; the whole table of specification 6 and 7 as tests | PA7 |
| **PA15** Site: catalog | all blocks of P1, each with example and states; keyboard and phone | PA7 |
| **PA16** Files | pieces, helper, preview, export. **Done** | PA7 |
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
| **SL2** | whether a permission provider answers for a player who is offline, or cannot tell. **There since the version after Beta 40** (`permission_flag::KNOWN`, `UNKNOWN`) | not used: `UNDEFINED` can still mean that the provider does not make the difference, so nobody changes anything after leaving the game (specification 6.9) | none |
| **SL3** | a call that is given up after a time of our choice; today 30 s | slow plugins (specification 18.4) | low; helpers wait instead |

## 14. What is shared with SoulMCP

| | Shared | How |
|---|---|---|
| **Settings of plugins** | yes | SoulMCP reads `<id>:panel` through `soulkit-api::panel::Reader` for `settings.list`, `.get`, `.set`. So authors describe settings once for people and agents; versions protect against an agent and a person working at once |
| **Description of functions** (`:tools`) | side by side | functions for agents are verbs with texts for a model, pages are for eyes. A button can name a function of `:tools` instead of describing it again (`tool: "price.set"`) |
| **Classes** | mapped | `normal` → change; `careful`, `power`, `secret` → danger; `locked` stays locked; no mark → danger |
| **Rule for entries** (`a.*`, `-a.b`, the more exact wins) | no, looked at with both built | SoulMCP compares texts with a `*` at the end, over fixed areas. A role goes by steps, covers what is below, has `*` in the middle, limits to objects and proposals. What is common is three lines |
| **Asking a person in the game** | no | SoulMCP's question is a job that goes on without a thread and is approved once or for a time; ours holds a save that several people can answer. Only the number is common |
| **Log as lines, with limits and blanked secrets** | no | SoulMCP writes calls into one file that is replaced at 20 MB; ours has days, is read back by pages, and `open.jsonl` depends on its order |
| **Rights themselves** | no | agents have keys and no UUID, people have a permission plugin |
| **HTTP server** | no | one listens, the other calls out |

Neither can change the other's keys, rights or marks. An agent cannot open a session of SoulPanel: `/soulpanel` refuses programs as senders.

## 15. Tests

| Where | What |
|---|---|
| `soulpanel-wire` | test vectors in Rust and TypeScript; every byte changed once; repeated, left out and swapped messages; fuzzing |
| `soulpanel-core` | table of the decision (verb × role × permission plugin × mark × kind of person); a session never gains a right, tried with random changes; what is not visible answers exactly like what does not exist; recorded messages (6.7) |
| `soulkit-api::panel` | test kit against a right plugin and one with 16 mistakes, each on its own; `interface-lock`; recorded messages (6.7) |
| Service | every limit, foreign header of a proxy, slow clients, the memory for all; with Chromium behind Caddy and nginx (`scripts/check.sh`); 500 rooms under load (`examples/load.rs`) |
| Site | each block in all states, keyboard, 360 px, axe; budgets G7 to G11 |
| On a server | T4 as a script, in parts that run side by side; `scripts/trial_people.py` for several people with different rights; pairings of 6.2 with the releases kept |

## 16. Risks

| Risk | What we do |
|---|---|
| **The delivered page is changed** | specification 7.4; self-hosting; daily check; said openly |
| Own protocol has a hole | known pattern, few parts, review before launch, version in the link |
| Authors do not take part | nearly free with SoulKit, example in Java, one description for SoulMCP and Soul2Web as well |
| Two systems for the same thing (Soul2Web) | clear difference, translator |
| The interface freezes a mistake | section 6.6: 1.0 only after five plugins had used it, and three rounds on paper (6.5) |
| Marks are wrong | unmarked is `power`; list in the check; the owner can make it stricter |
| The catalog becomes endless | a block comes when a real page needs it; P1 holds what section 11 of the specification uses |
| Slow foreign plugin holds up its own events | one question at a time, time limits, said in the reference |
| The theme is young | fixed version, own blocks stay ours until it takes them |
| Effort beside the other plugins | trial first; PA2 and the versions of PA9 and PA10 pay off without SoulPanel |
