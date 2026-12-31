# Messages between browser and game server

What the website asks and what the game server answers, inside the encrypted connection of [protocol.md](protocol.md). The plan and its reasons are in sections 4 to 6 of the [architecture](architecture.md). **State: a draft.** The website speaks it (`site/src/session.ts`, `site/src/read/`), and so do the plugin and the made-up game server in `site/src/demo/`. Section 8 holds what comes with abilities, and which of it the plugin has.

Bodies are CBOR maps with texts as names. In the tables `?` marks what may be missing. **Whatever a side does not know it passes over; it never fails because of it.** Section 7 says what the site makes of unknown words.

**What somebody may not see is answered exactly like what does not exist:** `not-found`, also for a plugin that would not answer, and in a table like a row that is not there. Of a table whose rows a role limits, the numbers count only what this person sees, and the menu has no `count`.

**Descriptions, shapes, choices and values have the words of the plugin interface** (`soulkit-api::panel`). SoulPanel passes them on as they are and only adds to them, so that what it does not know arrives whole. The tables name what the site uses.

## 1. Questions

The body of a question names it in `ask`. The answer is a map, too. `{refused: <word>, text?}` instead of an answer says that it is not possible; the text is shown as it is, and what SoulPanel says itself is in the language of the page. Words the site has sentences for: `not-found`, `no-answer`, `off`, `busy`, `stopping`, `limit`.

A **place** is `plugin`, `page` and, for one object of a page, `object?`. It stands directly in the message.

| `ask` | With | Answer |
|---|---|---|
| `start` | | section 2 |
| `log` | `count` | `log: [{id, at, text, detail?}]`, newest first. More of it with `log-2` (section 8) |
| `page` | place, `have?`: hash of a description the browser has kept | section 3. From then on the browser is told about changes there |
| `leave` | place | none: nobody looks at that page any more |
| `list` | place, `block`, `from`, `count`, `search?`, `where?: {path: value}`, where a value can also be `{from?, to?}`: the numbers between, with both ends, `sort?: [{path, down?}]`: by the first one, what is equal there by the next one | rows (section 4) |
| `options` | place, `path`, `text` | `options: [choice]`, up to 50. `path` can also be a field of a button. Without `object` also for a value nobody can change, if a table is filtered by it or `making` names it; whoever may see only some of the objects gets none then |
| `find` | `text` | `hits: [{place, title, group, path?, help?}]`; only with the ability `find-1` |
| `save` | `id`, `changes` | section 5 |
| `saved` | `id` | the answer of that `save`, once it is known. `not-found`: it never arrived, so nothing has happened |
| `drop` | `question`: its number | none: nobody waits for that answer any more |
| `language` | `language`: as in the greeting | none: from now on plugins are asked for their texts in it, and the news `pages` follows. Only with the ability `language-1` |
| `end` | | none: the news `end` follows |

Times (`at`) are seconds since 1970.

## 2. The start

| | |
|---|---|
| `server`, `person`, `role` | names, to be shown. `role` is by what the person is here: `Operator`, `Console`, or the names of their roles |
| `may?` | what the person may do beside pages: `sessions`, `guests`, `proposals`, `log`, `undo`. Whether the plugin can do it, too, its abilities say |
| `keep` | 32 bytes: the key for what this browser keeps (specification 18.2). The same for the same person, also in later sessions, so that unsaved changes come back with the next link |
| `plugins` | `[{id, title, version, help?, state?, pages: [{id, title, count?}]}]`, reduced to what the person may see. `state` says in words why a plugin cannot be used. `settings?`: what they may do with all settings of the plugin as a text, `export` and `import` (`settings-1`) |
| `waiting` | `[{place, path, text}]`: values that are saved and count after a restart, secrets as well |
| `files?` | `{most, piece}`: bytes of one file and of a piece at most. Missing: files are switched off here, or the plugin is older than `file-1` |

## 3. A page

| | |
|---|---|
| `title`, `help?` | of the page |
| `hash` | of the description as this person gets it |
| `description?` | missing if the hash is that of `have` |
| `values` | `{path: value}` as below. What has never been set may be missing |
| `can` | what the person may do here: `change`, `make`, `remove`; with `proposals-1` also `propose`, `propose-make`, `propose-remove` |
| `rows?` | `{<id of a block>: rows}`: the first 25 rows of its tables, so that nobody waits twice; all rows of an `ordered-table` |
| `object?` | `{title, help?}` of the object |
| `version?` | of the whole object; its removal names it |

**A description** is `{blocks, object?: [blocks], removal?, making?: {title?, help?, options?}, gone?: {path: why}}`. `making` says what the name of a new object is called and may be; `options` is the path whose proposals are such names. `object` is what one object of the page is made of: all share one description, so it is sent once. `removal` says what deleting one means. The site asks for the name of a new object, for each value that is not `optional` and has no default, and for an `area`; it is made at once, and its page follows.

**Kinds with a † are the website's own.** They are not in [the agreement for plugins](https://github.com/hthoene/SoulKit/blob/main/docs/panel.md), so another reader need not know them, and they can change with SoulPanel. A plugin that uses one names an `else`, or gives it a `path` and a `shape`. The same holds for what is said here of the other kinds and of fields and is not in the agreement, such as `aside`, `content`, `live`, `confirm`, `placeholders` or `address` of a link. All kinds without a † are in the agreement.

**In `blocks`** stand fields and other blocks. What has a `path` is a field.

| | Both |
|---|---|
| `id`, `kind` | its name on the page, and what draws it |
| `title`, `help?` | |
| `when?` | shown only if this holds: `{field, is: [values]}`, `{not}`, `{all: […]}`, `{any: […]}` |
| `else?` | what to draw if the kind is unknown: a map whose entries replace those here. Up to eight in a chain |
| `aside?` | stands beside the others on a wide screen. Only directly in `blocks` or `object` of the page |

| | Fields |
|---|---|
| `path` | the key in the file, for ever |
| `shape` | `{kind, …, else?}`, what the value may be. `else` is a simpler shape that every value fits as well |
| `mark` | `normal`, `careful`, `private`, `power`, `locked`. Missing: `power` |
| `counts?` | `now` (if missing), `reload`, `restart` |
| `default?` | shown if it differs |
| `none?`, `none-title?` | the value that means "none", and how it is called |
| `missing?` | the right that is missing; then it cannot be changed |
| `was?` | former paths |
| `optional?` | the value may be missing, so it can be taken away with `unset` |
| `secret?` | the value is never sent to the browser |
| `unit?` | shown behind a number |
| `options?` | the owner proposes the values; the site asks for them, and only they can be chosen |

**A value has the kind `field`, and the site picks what edits it by the shape:**

| Shape | Edited by | Value |
|---|---|---|
| `yes-no` | switch | yes or no |
| `whole {from?, to?}`, `decimal {from?, to?, decimals?}` | number | number |
| `text {least?, most?, markup?}`, `id {registry?}`, `world`, `color`, `checked` | line of text; with `options` a choice | text |
| `area` | a box: the world and two corners. A polygon: the world, two heights and its corners. Any other is shown and stays, unless somebody sets a box instead | text, as `cuboid <world> x,y,z x,y,z` or `poly2d <world> min-y max-y x,z x,z x,z …` |
| `word {words: [choice]}` | choice | text |
| `player` | with `options` a choice | id; its name stands in `names` |
| `list {of: word}`, or of one of the texts above with `options` | several choices | texts |
| `list {of: player}` | people | ids; names stand in `names` |
| `position` | X, Y, Z and the world; with `turned: true` on the field also `yaw` and `pitch`; with `one-world: true` without the world | `{x, y, z, world?, yaw?, pitch?}` |
| `list {of, most?}` | rows that can be moved; short texts side by side | list |
| `record {fields}` | each of its fields. What is in it besides stays | map |
| `map {of, most?}` | names somebody chooses, each with a value. `name-title` of the field says what the names are | map |
| any other | nothing: it is shown as text | |

`id`, `world` and a single `player` are searched for if the plugin can answer [`names`](#names-of-the-game), and typed otherwise. `color` is one of the 16 colours of the chat or `#rrggbb`. A `text` with `markup` gets buttons for its colours and shows what players will see; `look` (`chat`, `title`, `sign`, `item`) says where, and `placeholders: [choice]` what can be put in.

A **choice** is `{value, title?, help?}`. Up to four with a `help` stand below each other with it. `properties` of one says what else can be chosen about a block.

**Other kinds of a field are only hints.** One that is unknown or does not fit the shape is drawn as `field`:

| Kind | Shape |  |
|---|---|---|
| `long-text` | text | several lines |
| `code` | text | several lines for a program, with `language?`: `json`, `yaml`, `html`, `markdown`. A reason such as `line 3: …` stands at its line |
| `three-way` | word | `allow`, `deny`, or not set |
| `slider` | whole, decimal | needs `from` and `to`; `marks?: [number]` |
| `range` † | record with `from` and `to`, both numbers | `least?` between both |
| `duration` † | whole, decimal | `per?`: what the number counts: `seconds` (if missing), `milliseconds`, `ticks`, `minutes` |
| `date`, `time`, `date-time` † | text, checked | `2027-06-01`, `18:30`, `2027-06-01T18:30`; `from?`, `to?`, and `zone?` in words |
| `block` † | text, checked, id | a block with its properties, or a pattern that is typed |
| `item`, `entity`, `biome`, `sound`, `enchantment`, `group`, `permission` † | text, checked, id | a name that is searched for |
| `rules` † | record with `match` (`all`, `any`) and `rules`: a list of `{field, is, value}` | `subjects: [{value, title?, type?: number, comparisons: [choice], words?: [choice]}]` |

**A value from above:** what is not set can count as in something above it, such as a group. Its value then has `from: above`, or `above` beside its own value, and is changed by `set` and given back by `unset`. `above-title` of the field says what is above.

**Choices that depend on others:** `with: [path]` of the field names the values that are sent with the question for them (ability `with-1`).

| Kind of block | Holds |
|---|---|
| `section` | `blocks` |
| `flags` | `blocks`, `noun`: many fields, of which only those that are set are shown |
| `table` | `noun: {one, many}`, `columns: [{path, title, shape, unit?, sort?, search?, narrow?}]`, `sort?: [{path, down?}]`: how it is sorted at first, `order?: {path, within?}`, `filters?: [path]`, `empty?`, `chosen?: [button]`: for several objects (`do-2`, section 8). The name of each object stands in front, below `noun.one`, and is no column. What a filter offers is said by the field with its path in `object`, or by its column: `word` and `yes-no` are chosen, numbers are asked for as `{from?, to?}`, and what has `options` is searched for, of a list one entry. `narrow`: the column stays on a narrow screen. `edit`: the value can be changed in its row, also of several objects at once, if its field in `object` can be changed and the cell comes with its version. For `order` see below |
| `ordered-table` † | `noun`, `group-noun`, `order` (a field of kind `order` with `groups: [choice]`), `blocks` (numbers to be edited in the row), `add?` (the path whose options can be added), `empty?`. Up to 500 rows; ability `ordered-table-1` |
| `tabs` † | `blocks`, each of them behind a tab with its `title`. A tab with unsaved changes has a mark |
| `columns` † | `blocks`, up to three beside each other where there is room; `weights?: [number]` |
| `cards`, `master-detail` † | as a `table`, without `order`: for few objects that say more, and with the list beside the object that is open |
| `tree` † | `noun`, `parent`: the path of the value that names the object above, a field of `object`. Its cell comes with the rows |
| `map` † | `content`: the path of a value `{shapes: [{id, title, from: [x, z], to: [x, z]}], facts: [{title, text}]}`. Ability `map-1` |

**An order people give:** with `order` the objects can be moved by hand, by mouse, finger and keys. `path` is their number, the lowest first; with `within` each value there is a group with an order of its own. The list without `sort` comes in that order, and every row brings the cells of both paths **with their versions**, whether they are columns or not. Without them, or if the person may not change one of them, nothing can be moved. The site fetches all objects for it, up to 500. A move is an ordinary `set` (or `unset`) of these values: what was moved gets a number between its neighbours, and only if none is left some of those around it get new ones. A move that needs more than 100 of them is refused. With `options` the field of `within` names its groups, also empty ones.

A `section` can lie in another. With `folded: true` it is closed until somebody wants it or something in it has to be seen. A field of `flags` with `of: <path>` stands beside the one it belongs to.

**Blocks that only show something** say it themselves or name a path in `content`; what its value holds counts before what the block says. None of it can be changed or is ever sent back.

| Kind | Shows |
|---|---|
| `text`, `notice` | `text` (or the value itself): paragraphs, `#` headings, lists, `**bold**`, `` `code` `` and `[links](https://…)`; HTML stays text. `tone` of a notice: `info`, `good`, `warning`, `bad` |
| `facts` | `facts: [{title, value, unit?, help?}]` |
| `badge` † | `value` or `text`, `tone?` |
| `metric` † | `value`, `unit?`, `compare?: {text, direction?: up, down, unchanged}`, `course?: [number]` |
| `meter` † | `value`, `from`, `to`, `unit?`, `good?: {from, to, title?}` |
| `chart` † | `look`: lines if missing, `bars` or `heatmap`; `labels: [text]` or `times: [seconds]`; `series: [{title, values: [number or none]}]`, up to 5 with 500 points; `unit?`, `row-title?` |
| `log` † | `entries: [{at, text, detail?, id?}]`, newest first |
| `picture` † | `value`: the bytes of a PNG or JPEG up to 1 MB; `text?`, `alt?` |
| `preview` † | what would happen: `facts?`, `was?` and `now?` as texts of several lines, `text?` |
| `link` | `to: {plugin?, page, object?, block?}`, or `address`, which is shown in full before it is opened |
| `progress` † | `share` from 0 to 1 and `text?`; without `content` the work that goes on for this page |
| `part-of-page` † | `of: {plugin?, page, object?, block}`: a block of another page, with the rights there |

`live: <seconds>` asks for the content again that often, at least every two seconds apart, and only while it can be seen. `ask: true` asks when it comes into view and whenever one of the values named in `with: [path]` was typed differently; these are sent along unsaved. Both need the ability `read-1`; without it stays what came with the page.

**What does something:**

| Kind | Holds |
|---|---|
| `button` | `title` says what happens. `mark` (`careful`: a yes first; `power`: a yes in the game; missing: `power`), `confirm?: true`, `type-to-confirm?`: a word to be typed, `missing?`, `blocks?`: fields that are asked for first. Their values belong to the button, not to the page |
| `steps` † | the same with each of its `blocks` as a step of its own. Every finished step is sent with `step` and only checked; nothing happens before the last |
| `import` | takes a file: `title`, `help?`, `mark`, `missing?`, `kinds: [ending]` in small letters without a dot, `most`: bytes, `several?`: more than one can be chosen, and each goes its own way. Ability `file-1` |
| `export` | gives a file: `title`, `help?`, `mark`, `missing?`. Ability `file-1` |

A field with `tell: true` tells its owner what was typed, like a button with its path as name, and gets proposals for other fields.

| Question | Answer | Ability |
|---|---|---|
| `do {id, place, button, values?: {path: value}, step?, asked?, objects?}` | `{done: {text?, values?, link?, blocks?}}`: `values` become changes on the page that nobody has saved, `link` is a place the site goes to, `blocks` are shown below the button. `{order: id}`: it goes on. `{ask, text}`: nothing has happened yet; with a yes the same comes again with `asked: true`. Refused with `at: [{path, text}]`. `saved` asks about it if the connection breaks | `do-1` |
| `orders` | `{orders: [{id, plugin, title, page?, object?, by?, since, share?, text?, end?, cancel?}]}`: what goes on or has ended lately. `end`: `done`, `unsaved`, `refused`, any other means that a part may have happened. `cancel: true`: it can be stopped. With `false` or without the field the site offers no "Stop" and says that it cannot be stopped | `do-1` |
| `cancel {order}` | an empty map | `do-1` |
| `read {place, paths, with?: {path: value}}` | `{values}` | `read-1` |

A page has at most 400 parts in 8 levels.

**A value:**

| | |
|---|---|
| `value` | what is in force |
| `version` | understood only by its owner. **What is not there has the version `none`,** and may be missing in the answer |
| `stored?` | what the file has, if that is something else: it waits for a restart |
| `set?` | instead of `value` for a secret: whether there is one in force |
| `set-stored?` | of a secret: whether the file has one, as long as that is not the one in force. Without it, `counts` at a secret says only that a change waits |
| `counts?` | when `stored`, or the secret in the file, counts, if that is not what the field says: a file edited by hand waits for a `reload` |
| `names?` | `{id: name}` for ids in the value |
| `by?` | `{name, how, at?}`: who changed it last |
| `from?` | `above`: `value` is that of what stands above |
| `above?` | beside an own value: what would count without it |
| `text?` | something to be said about it, for instance that it could not be written |

### Names of the game

| Question | Answer | Ability |
|---|---|---|
| `names {of, text}` | `{names: [{value, title?, help?, properties?: {name: [value]}}]}`, at most 50 that fit the text. `of`: `item`, `block`, `entity`, `biome`, `sound`, `enchantment` or another registry, and `player`, `group`, `permission`, `world` | `names-1` |
| `here {what}` | `{value}`: for `position` where the person stands, as a value of that shape; for `selection` what they have marked, as an `area`. Refused with a reason if they are not in the game or have marked nothing | `here-1` |

## 4. Rows

`{paths, rows: [[id, title, cells, {help?, colour?, versions?, version?}]], names?, total?, all?, more?}`. `paths` names the cells once. `names` is `{id: name}` for ids in all of the cells. `total` counts what was found, `all` everything; without them the site only knows whether there is `more`. `versions` (of the cells) is needed where they can be edited in the row or make up an [order](#3-a-page), `version` (of the whole object) where it can be changed or removed there, or one of the buttons in `chosen` can be pressed for it. Cells without versions are only shown.

## 5. Saving

The browser makes up the `id` and sends a save **once**. After a lost connection it asks `saved`.

**`changes`** are carried out in their order: values, then places, then removals. Each has a place and either values (the first three), or `make`, `move` or `remove`:

| | |
|---|---|
| `set` | `{path: {value, version}}`, the version the person saw |
| `unset` | `{path: version}`: the value shall not be there any more. There is no `set` with null |
| `add`, `take` | `{path: [ids]}`: into and out of a list of people, without a version, so that two persons can do it at once |
| `make` | `{path: value}`: a new object with these values. Its place names it as `object` |
| `move` | `{from, group, behind}`: from this group into that one, behind that object, or to the top with null. Beside `make` it says where the new one goes: without `from`, and without `behind` to the end |
| `remove` | the version of the whole object that was shown |

`propose`, `decide` and `undo` (section 8) have an `id` like a save and are asked for with `saved` in the same way.

**While it runs** the news `work {id, step, plugin?}` says `checking`, `asked` (a question waits in the game), `saving` or `in-force`.

**The answer:** `plugins: [{plugin, result, text?, at?: [{change, path?, text?, now?}], made?: [{change, object}]}]`. `made` names new objects that have got another name than the one that was sent.

| `result` | |
|---|---|
| `saved` | in force and on the disk |
| `in-force` | in force, not on the disk yet; `text` says why |
| `refused` | nothing changed; `at` names changes by their number |
| `conflict` | nothing changed; `now` is the present value |
| `unknown` | nobody knows. The site asks for the page again |

## 6. News

| `news` | With | |
|---|---|---|
| `changed` | place, `values`, `version?` | only for open pages. `version` of the whole object, if it is one |
| `rows` | place of the list, `paths`, `rows`, `order?` | rows that are different. `order`: which ones there are, or their order, may be different as well |
| `gone` | place | the object is deleted |
| `pages`, `rights` | | the site asks for the start and the open pages again |
| `work` | section 5 | |

`code`, `open` and `end` belong to [protocol.md](protocol.md).

## 7. How it grows

- **Additions only.** `can` in the greeting and in `open` names abilities; whoever does not see one does without. The plugin names these for questions: `names-1`, `here-1`, `with-1`, `do-1`, `do-2`, `read-1`, `read-2`, `file-1`, `settings-1`, `language-1`. The site names `base-1`, `find-1`, `log-1`, `ordered-table-1`, `map-1` and `proposals-1`.
- **What the site does not know:** a block is drawn as its `else`, without one as `field` if it has a path and a shape, or as `section` if it has `blocks` (not a `button`); otherwise its value is shown as text and never sent back. An unknown shape counts as its `else`; a mark counts as `power`; `counts` as "not known"; a verb allows nothing; a condition hides nothing; a result as `unknown`; news and steps are passed over. Entries of a list that are of an unknown type stay in it.
- **Renamed and removed fields:** `was` and `gone`. What somebody has typed moves along, or is listed with the reason.
- **Tests:** `site/tests/newer.test.ts` holds a description of an invented later version; `site/tests/sizes.test.ts` holds the sizes of specification 18.8.

## 8. What comes with abilities

The plugin names an ability in `open` once it has everything of it. `may` in the start says what this person may use of it.

| Ability | |
|---|---|
| `sessions-1` | **there.** Everybody but guests sees their own sessions with those of their guests, or all of them with `soulpanel.sessions.others` |
| `language-1` | **there.** The language can change while the session is open. Without it another one counts from the next connection on |
| `guests-1` | **there.** Who may invite sees whom they have invited, or all with `soulpanel.sessions.others`. Inviting and removing is for the game alone, so that no page can let anybody in |

| `ask` | With | Answer |
|---|---|---|
| `sessions` | | `sessions: [{id, person, kind, by?, browser?, sign?, since, here, this?, can-end?}]`. `kind` is `player`, `console` or `guest`, `by` who has invited the guest, `sign` the letters by which two browsers of the same name are told apart, `here` whether it is connected, `this` whether it is the one that asks |
| `end-session` | `session`: its id | an empty map. One's own ends with the reason `here`, others with `game` |
| `guests` | | `guests: [{id, name, by, role, until, state}]`. `state`: `open` (the link waits for them), `here`, `away` (not connected), `closed` (they need a new link) |

**`log-2`: there.** `log {count, before?, search?, where?: {plugin?, person?, kind?, from?, to?}}` answers `log: [{id, at, kind, person, by?, browser?, text, detail?, why?, result?, undo?, number?}]`, newest first, and `more?`: a place that goes back as `before` for what is older. A page can come with fewer lines than wanted, or none, and `more` all the same: the server looks through a part of the files at a time. `kind` is `change`, `refusal`, `question`, `proposal`, `session`, `guest` or `other`. Everybody reads their own lines, with `soulpanel.log` those of all, and nobody any about a place they may not see. `detail` is missing where they may not see one of the values. `person` also finds the guests of that one; `from` is within, `to` is not. `undo` is `yes` or `done`, with the `number` for `undo`, and is there only for whoever may take changes back.

**`undo-1`: there.** `undo {id, numbers: [number]}` answers like `save`, with the same news while it runs, and `saved` asks for its end. It is a new change with the old values: a value that is another one by now is a `conflict`. `refused: "not-found"`: nothing is kept under the number any more, or it was taken back already; `text` says which. A change that has set a secret has no number.

**`proposals-1`: there.** The site names it in its greeting, too.

| `ask` | With | Answer |
|---|---|---|
| `propose` | `id`, `changes` as in `save`, `why?` | `proposal`: its number. Or `plugins` like `save`, if something of it is refused: then nothing is kept |
| `proposals` | | `proposals: [{id, person, by?, at, until, why?, own?, count, places: [{plugin, page, object?, title}]}]`: one's own, and those one may decide about |
| `proposal` | `proposal`: its number | the same with `changes`, below |
| `decide` | `id`, `proposal`, `yes: [{index, version?}]`, `no: [index]`, `why?` | like `save`, with `plugins` empty if there is only a no. Taking one's own back is a no to all of it |

A change of a proposal is `{index, plugin, page, object?, where, title, verb, path?, was?, value?, now?, version?, shape?, mark, names?, state, can?, missing?}`. `index` stays the same as long as there is the proposal; what is decided is not in the list any more. `where` and `title` are for people. `verb` is `set`, `unset`, `add`, `take`, `make` or `remove`; of `make` the `value` is a map, and `titles` names its values. `names` is that of a value: `{id: name}` for the people in any of its values. `was` is what it was then, `now` what it is, with its `version`, which goes back with the yes: so nobody agrees to something else than they have seen. `state` is `same`, `changed` (since it was proposed), `gone` (the object or the value) or `done` (it is so already). `can` says that this person may agree, else `missing` says why not.

`save` can answer `proposal` as well, to a site that names `proposals-1`: if somebody else has to agree in the game (`confirm.power = "other"`) and nobody who may is there, the change waits as a proposal.

**A field a proposal would be made of** has `proposes: true` in the description. It comes only to a site that names `proposals-1` in its greeting; for any other it is closed and has `missing`. `save` refuses a change of such a field.

**`do-1`: there**, with `do`, `orders` and `cancel` of section 3.

- `values` holds what was typed into the fields inside the block, or the value of the field with `tell`. Any other path is refused, like what does not fit its field, with `at`.
- With the mark `power`, or if the plugin wants a yes, the question is asked in the game and `do` answers after it: a page alone could say yes by itself. So the answer never is `ask` for now.
- A `step` is checked by the server against the fields and the rights, not by the plugin: the interface to plugins cannot ask about a single step yet. A good one answers an empty `done`.
- A field with `tell` that gives power, or would become a proposal, is not sent before it is saved.
- `done` leaves out values and blocks this person may not see, and secrets.
- `orders` holds what this person has begun: what goes on, also since before a restart of the game server if its plugin still knows it, and for ten minutes what is over. `answer` is that of `do` once it is over. `cancel` takes `plugin`, too, and answers when the plugin has heard it; whether it stops, `orders` says. What somebody else has begun is not there.
- The news `work` and the question `saved` are those of a save. If the server was restarted meanwhile, `saved` answers with `plugins`, as for a save. `refused: "unknown"` means that nobody knows whether it was done: a site never presses again by itself.

**`do-2`: there.** A button for several objects somebody has chosen in a table. Such buttons are blocks `button` in the list `chosen` of a `table`, with `mark` and `missing` like any other.

- `do {id, plugin, page, button, objects: [{object, version}], values?}` presses it once for all of them. There is no `object` beside `objects`. `version` is that of the row (section 4). There are 1 to 100, none twice.
- The answer is `{done: {text?, link?, blocks?, objects: [{object, refused?, text?, version?}]}}`, with one entry for each in the order of the request. Without `refused` it was done to this one, and `version` is its new one. `refused` is `not-found` (also for one this person may not see), `conflict`, `not-allowed`, `invalid`, `unknown` (nobody can say), or a word of the plugin; `text` says why. **It is `done` also if every one was refused.**
- `{order, objects?}`: it goes on. `objects` are only those refused before it began; the others stand in the `answer` of `orders`.
- **The whole request is refused,** and nothing was done: `not-understood` (no objects, one twice, or the plugin cannot do it), `limit` (more than 100, or with power more names than the game can show), `invalid` (a button that is not in `chosen` with `objects`, or one that is without; fields as for one, with `at`), `not-allowed` (the button itself), `not-agreed`.
- `careful` and `power` hold as for one object: `careful` is asked about once in the browser, with the number of objects, and `power` once in the game, which names all of them.

**`read-1`: there.** What is not there or may not be seen is missing in `values`.

**`read-2`: there.** `with: {path: value}` names values as they are typed and not saved, `null` for one that is not there. The answer has the values of `paths` as they would be then. Only what is worked out of others changes, a block with `with: [path]` in its description; any other value comes as it stands. It never changes anything, and needs only the rights to see.

- Every value of `with` can be sent, also those nobody has touched: what is the same as on the server does not count.
- `not-understood`: the plugin cannot say it before it is saved. `not-allowed`: a value that gives power or is a secret, which is only sent to be saved. `invalid` with `at`: it does not fit its field, such as a number somebody is still typing. `not-found`: a path this person may not see. The site keeps what it shows then, marked as the saved state.
- The site asks 0.4 seconds after the last letter, and sends only what was typed. It does so for fields and for blocks that show something, but not for a field with `options`, whose `with` is about [its choices](#3-a-page).

**`size` of a field:** `short`, `half` or `full` says how much room it needs. It is a hint from the plugin; without it or with another word the site chooses. The site puts neighbours with `half` beside each other where there is room, and gives a kind that always needs the whole width, such as a list, that width.

**`file-1`: there.** Files into a plugin and out of it, in pieces. SoulPanel hands each piece on and keeps none.

| `ask` | With | Answer |
|---|---|---|
| `import` | `id`, place, `block`, `name`, `bytes` | `{at}`: from here on it is sent. The same again after a lost connection says how much is there |
| `import` | `id`, `at`, `piece`: up to `files.piece` bytes, as bytes | `{at}`: the next piece begins here, **whatever was sent** |
| `import` | `id`, `checksum`: SHA-256 of the whole in hexadecimal digits | `{at, preview: {text, mark, blocks?}}`. Without `preview`: is `at` smaller than the file, something is missing; else the plugin still reads it, and the same is asked again after half a second |
| `do` | `id`: a new one, place, `button`: the id of the block, `file`: the `id` of the import | like any `do`, with `work`, `saved`, and the question in the game if `preview.mark` is `power` |
| `export` | `id`, place, `block` | an empty map: it is being made. Or as below |
| `export` | `id`, `at` | `{file: {name, bytes, checksum}, piece}`: what begins there. Without `file` it is still being made, and the same is asked again after half a second. After the last piece the browser compares the checksum |
| `import`, `export` | `id`, `cancel: true` | an empty map, also if there is nothing under the `id` |

- `id` has 1 to 64 letters and is made up for each file. **One step is asked after the other has been answered.** One file at a time comes in for a session, and one goes out.
- **What passes** and keeps the file: `busy` without `running`, `offline`, `limit` (many questions, or the amount of the day: `text` says which), `no-answer`. The same is asked again after a second. **Any other refusal ends the file,** and nothing of it is left: `invalid` (kind, size, checksum, or the plugin cannot read it: `text` says what), `not-allowed` (also in the middle, if the right is gone), `not-found` (it is not on its way any more, for instance after a restart: begin again), `off`, `failed`.
- `busy` with `running: {id, plugin, page, object?, block, name, bytes, at}`: another file of this session is on its way, for instance from before the page was loaded anew. It can be gone on with, if the person chooses the same file again, or cancelled. After ten minutes without a step it gives way by itself.
- `do` with `file`: `invalid` if nobody has seen a preview yet. A no in the game keeps the file, so that it can be confirmed again. Once the plugin was asked, the file is used up, whatever it has answered. A preview nobody confirms is gone after an hour, and with the session.
- `mark` of a preview is the stronger one of the block and of this file: a list with a command in it can be `power` although others are not.
- `missing` of an `export` can name a right to see something: the file has every value, so only who may see all of them gets it.

**`settings-1`: there.** All settings of a plugin as one text, for each plugin with pages, whether it knows of files or not.

| `ask` | With | Answer |
|---|---|---|
| `settings` | `plugin` | `{name, text, left}`: a name for the file, the text to be saved, and what is not in it, such as secrets |
| `settings` | `plugin`, `text` | `{changes, left, same}`: what would be different. **Nothing is changed** |

- `changes` are like those of a proposal: `{index, plugin, page, object?, where, title, verb, path?, now?, value?, version?, shape?, mark, names?, titles?, proposes?}` with the verbs `set`, `unset` and `make`. Those the person wants are put into the bar like typed ones and saved with `save`, which asks for all rights again. `same` counts values that are as in the text.
- `left` is `[{plugin, page, object?, path?, title?, text}]`, and `text` says why: a secret, a value there is not, one that does not fit or may not be changed.
- Refused with `invalid` if the text is none of these, is of another plugin or of a newer SoulPanel, and with `limit` above 512 kB or 200 objects of a page.
- What counts as a setting: pages without objects, and those whose objects are settings as well (`settings: true` in `describe`, such as limits for each group). Which rights it takes: `soulpanel.export.<plugin>.<page>` and `soulpanel.import.<plugin>.<page>`; pages without it are left out.

**News without content:** `sessions`, `guests` and `proposals` say that the list is different. Whoever shows it asks again.
