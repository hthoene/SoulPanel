# Messages between browser and game server

What the website asks and what the game server answers, inside the encrypted connection of [protocol.md](protocol.md). The plan and its reasons are in sections 4 to 6 of the [architecture](architecture.md). **State: a draft.** The website speaks it (`site/src/session.ts`, `site/src/read/`), and so does the made-up game server in `site/src/demo/`. The plugin follows.

Bodies are CBOR maps with texts as names. In the tables `?` marks what may be missing. **Whatever a side does not know it passes over; it never fails because of it.** Section 6 says what the site makes of unknown words.

## 1. Questions

The body of a question names it in `ask`. The answer is a map, too. `{refused: <word>, text?}` instead of an answer says that it is not possible; the text is shown as it is. Words the site has sentences for: `not-found`, `no-answer`, `off`, `busy`, `stopping`, `limit`.

A **place** is `plugin`, `page` and, for one object of a page, `object?`. It stands directly in the message.

| `ask` | With | Answer |
|---|---|---|
| `start` | | section 2 |
| `log` | `count` | `log: [{id, at, text, detail?}]`, newest first |
| `page` | place, `have?`: hash of a description the browser has kept | section 3. From then on the browser is told about changes there |
| `leave` | place | none: nobody looks at that page any more |
| `list` | place, `block`, `from`, `count`, `search?`, `where?: {path: value}`, `sort?: {by, down}` | rows (section 4) |
| `options` | place, `path`, `text` | `options: [word or {word, title, help?}]`, up to 50 |
| `find` | `text` | `hits: [{place, title, group, path?, help?}]`; only with the ability `find-1` |
| `save` | `id`, `changes` | section 5 |
| `saved` | `id` | the answer of that `save`, once it is known. `not-found`: it never arrived, so nothing has happened |
| `drop` | `question`: its number | none: nobody waits for that answer any more |
| `end` | | none: the news `end` follows |

Times (`at`) are seconds since 1970.

## 2. The start

| | |
|---|---|
| `server`, `person`, `role` | names, to be shown |
| `keep` | 32 bytes: the key for what this browser keeps (specification 18.2). The same for the same person and browser |
| `plugins` | `[{id, title, version, help?, state?, pages: [{id, title, count?}]}]`, reduced to what the person may see. `state` says in words why a plugin cannot be used |
| `waiting` | `[{place, path, text}]`: values that are saved and count after a restart |

## 3. A page

| | |
|---|---|
| `hash` | of the description as this person gets it |
| `description?` | missing if the hash is that of `have` |
| `values` | `{path: value}` as below. What has never been set may be missing |
| `can` | what the person may do here: `edit`, `make`, `remove` |
| `rows?` | `{<id of a block>: rows}`: the first 25 rows of its tables, so that nobody waits twice; all rows of an `ordered-table` |
| `object?` | `{title, help?}` of the object |

**A description** holds `title`, `help?`, `blocks`, `aside?` (beside them on a wide screen), `gone?: {path: why}` and, for a page with objects, `object?: {blocks, aside?, removal?}`. All objects of a page share one description, so it is sent once. `removal` says what deleting means.

**In `blocks`** stand fields and blocks. What has a `path` is a field.

| | Both |
|---|---|
| `kind` | what draws it |
| `title`, `help?` | |
| `when?` | shown only if this holds: `{field, is: [values]}`, `{not}`, `{all: […]}`, `{any: […]}` |
| `else?` | what to draw if the kind or shape is unknown: the name of a kind, or a map whose entries replace those here. Up to three in a chain |

| | Fields |
|---|---|
| `path` | the key in the file, for ever |
| `shape` | `{is: …}`, what the value may be |
| `mark` | `normal`, `careful`, `private`, `power`, `locked`. Missing: `power` |
| `counts?` | `now` (if missing), `reload`, `restart` |
| `default?` | shown if it differs |
| `none?`, `none-title?` | the value that means "none", and how it is called |
| `missing?` | the right that is missing; then it cannot be changed |
| `was?` | former paths |
| `unit?`, `ask?` | shown behind a number; the options are asked for |

| Kind of field | Shapes | Value |
|---|---|---|
| `switch` | `yes-no` | yes or no |
| `number` | `whole {from?, to?}`, `decimal {from?, to?, decimals}` | number |
| `text`, `long-text` | `text {least?, most?}`, `id` | text |
| `secret` | `text` | is never sent to the browser |
| `choice`, `choices` | `word {words}`, `list {of: word}`; each word a text or `{word, title, help?}` | text; texts |
| `three-way` | `word` with `allow` and `deny` | text or null |
| `people` | `list {of: player}` | ids; names stand in `names` |

| Kind of block | Holds |
|---|---|
| `section` | `id`, `blocks` |
| `flags` | `id`, `blocks`, `noun`: many fields, of which only those that are set are shown |
| `table` | `id`, `noun: {one, many}`, `columns: [{path, title, unit?, numeric?, sort?, phone?}]`, `filters?` (fields of kind `choice`), `searches?`, `empty?` |
| `ordered-table` | `id`, `noun`, `group-noun`, `order` (a field of kind `order` with `groups`), `blocks` (numbers to be edited in the row), `add?` (the path whose options can be added), `empty?`. Up to 500 rows; ability `ordered-table-1` |
| `map` | `id`, `content`: the path of a value `{shapes: [{id, title, from: [x, z], to: [x, z]}], facts: [{title, text}]}`. Ability `map-1` |

A page has at most 400 parts in 8 levels.

**A value:**

| | |
|---|---|
| `value` | what is in force |
| `version` | understood only by its owner. **What is not there has the empty text as its version** |
| `stored?` | what the file has, if that is something else: it waits for a restart |
| `set?` | instead of `value` for a secret: whether there is one |
| `names?` | `{id: name}` for ids in the value |
| `by?` | `{name, how, at?}`: who changed it last |
| `text?` | something to be said about it, for instance that it could not be written |

## 4. Rows

`{paths, rows: [[id, title, cells, {help?, colour?, versions?}]], total?, all?, more?}`. `paths` names the cells once. `total` counts what was found, `all` everything; without them the site only knows whether there is `more`. `versions` is needed where cells can be edited in the row.

## 5. Saving

The browser makes up the `id` and sends a save **once**. After a lost connection it asks `saved`.

**`changes`** are carried out in their order: values, then places, then removals. Each has a place and one or more of these:

| | |
|---|---|
| `set` | `{path: {value, version}}`, the version the person saw |
| `add`, `take` | `{path: [ids]}`: into and out of a list of people, without a version, so that two persons can do it at once |
| `make` | `{set, title?, group?, behind?}`: a new object |
| `move` | `{from, group, behind}`: from this group into that one, behind that object, or to the top with null |
| `remove` | `{versions: {path: version}}`: of everything that was shown |

**While it runs** the news `work {id, step, plugin?}` says `checking`, `asked` (a question waits in the game), `saving` or `in-force`.

**The answer:** `plugins: [{plugin, result, text?, at?: [{change, path?, text?, now?}]}]`.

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
| `changed` | place, `values` | only for open pages |
| `rows` | place of the list, `paths`, `rows`, `order?` | rows that are different. `order`: which ones there are, or their order, may be different as well |
| `gone` | place | the object is deleted |
| `pages`, `rights` | | the site asks for the start and the open pages again |
| `work` | section 5 | |

`code`, `open` and `end` belong to [protocol.md](protocol.md).

## 7. How it grows

- **Additions only.** `can` in the greeting and in `open` names abilities; whoever does not see one does without. The site names `base-1`, `find-1`, `log-1`, `ordered-table-1` and `map-1`.
- **What the site does not know:** a field or block is drawn as its `else`, otherwise its value is shown as text and never sent back; a mark counts as `power`; `counts` as "not known"; a verb allows nothing; a condition hides nothing; a result as `unknown`; news and steps are passed over. Entries of a list that are of an unknown type stay in it.
- **Renamed and removed fields:** `was` and `gone`. What somebody has typed moves along, or is listed with the reason.
- **Tests:** `site/tests/newer.test.ts` holds a description of an invented later version; `site/tests/sizes.test.ts` holds the sizes of specification 18.8.
