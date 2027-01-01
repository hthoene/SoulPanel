// Reads what the game server's side makes of the recorded messages of plugins, as the site does:
// nothing of a description is unknown here, and every value arrives. The file is written by the test
// `recorded` of soulpanel-core with RECORDED=<file>.
// usage: node --import ./tests/tsx.mjs tests/talk/recorded.ts <file>
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inspect } from 'node:util';
import { blockKinds } from '../../src/blocks/register.ts';
import { type Item, NOT_THERE, type SaveResult, type Stamped } from '../../src/protocol.ts';
import {
  readAllRows,
  readCan,
  readChoices,
  readDone,
  readRows,
  readSaved,
  readStart,
  readValues,
  readWork,
} from '../../src/read/answers.ts';
import { readItems, readPage } from '../../src/read/page.ts';
import { at, flag, list, map, maps, number, text } from '../../src/read/parts.ts';
import { type Cbor, decode } from '../../src/wire/cbor.ts';
import type { Fields } from '../../src/wire/news.ts';

type Message = {
  readonly name: string;
  readonly function: string;
  /** As the plugin has said it. */
  readonly said: Fields;
  /** What came to the browser, in hexadecimal digits. */
  readonly sent: string;
};

const [, , file] = process.argv;
if (!file) throw new Error('usage: recorded.ts <file>');
const messages = JSON.parse(readFileSync(file, 'utf8')) as readonly Message[];

/** Those of this name anywhere in a description, but for what is only drawn instead of something. */
function named(from: Cbor | undefined, name: string, all = new Set<string>()): Set<string> {
  if (Array.isArray(from)) for (const one of from as readonly Cbor[]) named(one, name, all);
  else if (from && typeof from === 'object') {
    for (const [key, one] of Object.entries(from)) {
      if (key === name && typeof one === 'string') all.add(one);
      else if (key === 'blocks' || key === 'object') named(one, name, all);
    }
  }
  return all;
}

function check(items: readonly Item[], said: readonly Cbor[]): void {
  const seen = new Set<string>();
  const look = (all: readonly Item[]) => {
    for (const item of all) {
      assert.notEqual(item.kind, 'unknown', inspect(item.raw));
      seen.add('path' in item ? item.path : item.id);
      if (!('path' in item)) look(blockKinds.get(item.kind)?.items?.(item) ?? []);
      // What is asked for before something is done.
      if (item.kind === 'button') look(readItems(item.raw));
    }
  };
  look(items);
  for (const path of named(said, 'path')) assert.ok(seen.has(path), `${path} is not there`);
}

function checkValue(now: Stamped | undefined, said: Fields): void {
  assert.ok(now);
  assert.equal(now.version, text(said, 'version') ?? NOT_THERE);
  if (at(said, 'set') !== undefined) {
    assert.equal(now.isSet, flag(said, 'set'));
    const willBe = at(said, 'set-stored');
    if (willBe !== undefined) assert.equal(now.value, willBe === true ? true : null);
    return;
  }
  const own = at(said, 'value') ?? null;
  if (text(said, 'from') === 'above') return assert.deepEqual(now.above ?? null, own);
  const stored = at(said, 'stored');
  assert.deepEqual(now.value, stored ?? own);
  if (stored !== undefined) assert.deepEqual(now.until ?? null, own);
}

function checkRefusal(sent: Fields, said: Fields): void {
  const [result] = readSaved(sent).results;
  if (!result) {
    assert.equal(text(sent, 'refused'), text(said, 'refused'));
    return assert.ok(text(sent, 'text'));
  }
  assert.equal(result.result, text(said, 'refused') === 'conflict' ? 'conflict' : 'refused');
  assert.ok(result.text);
  for (const [index, place] of maps(said, 'at').entries()) {
    const one: SaveResult['at'][number] | undefined = result.at[index];
    assert.equal(one?.change, number(place, 'change'));
    assert.equal(one?.path, text(place, 'path'));
    assert.equal(one?.text, text(place, 'text'));
    if (result.result === 'conflict') checkValue(one?.now, place);
  }
}

const checks: Record<string, (sent: Fields, said: Fields, name: string) => void> = {
  describe(sent, said) {
    const [plugin] = readStart(sent).plugins;
    const pages = maps(said, 'pages').map((page) => [text(page, 'id'), text(page, 'title')]);
    assert.deepEqual(
      plugin?.pages.map(({ id, title }) => [id, title]),
      pages,
    );
  },
  page(sent, said) {
    const page = readPage(map(sent, 'description') ?? {});
    check([...page.items, ...page.aside], list(said, 'blocks'));
    check([...(page.object?.items ?? []), ...(page.object?.aside ?? [])], list(said, 'object'));
    assert.ok(readCan(sent).can.size >= 0);
    assert.ok(readAllRows(map(sent, 'rows')));
  },
  read(sent, said) {
    const values = readValues(map(sent, 'values'));
    const all = Object.entries(map(said, 'values') ?? {});
    for (const [path, one] of all) checkValue(values.get(path), one as Fields);
  },
  list(sent, said) {
    const { rows, more, total } = readRows(sent);
    assert.equal(more, text(said, 'next') !== undefined);
    assert.equal(total, number(said, 'total'));
    assert.equal(rows.length, maps(said, 'rows').length);
    for (const [index, row] of maps(said, 'rows').entries()) {
      assert.equal(rows[index]?.id, text(row, 'object'));
      assert.equal(rows[index]?.title, text(row, 'title') ?? text(row, 'object'));
      assert.equal(rows[index]?.version, text(row, 'version'));
      const values = map(row, 'values') ?? {};
      for (const [path, cell] of rows[index]?.cells ?? []) {
        assert.deepEqual(cell.value, at(map(values, path) ?? {}, 'value') ?? null);
      }
    }
  },
  options(sent, said) {
    const all = readChoices(sent).map(({ value }) => value);
    assert.deepEqual(
      all,
      maps(said, 'options').map((one) => text(one, 'value')),
    );
  },
  check: (sent) => assert.equal(readSaved(sent).results[0]?.result, 'saved'),
  apply(sent, said) {
    const word = at(said, 'saved') === false ? 'in-force' : 'saved';
    assert.equal(readSaved(sent).results[0]?.result, word);
  },
  do(sent, said) {
    const done = readDone(sent);
    const own = map(said, 'done');
    if (!own) return assert.equal(done?.kind, 'work');
    assert.ok(done?.kind === 'done');
    assert.equal(done.text, text(own, 'text'));
    assert.deepEqual(done.values, map(own, 'values') ?? {});
    const each = ({ object, refused, text: why, version }: (typeof done.each)[number]) => [
      object,
      refused,
      why,
      version,
    ];
    const names = ['object', 'refused', 'text', 'version'];
    assert.deepEqual(
      done.each.map(each),
      maps(own, 'objects').map((one) => names.map((name) => text(one, name))),
    );
    check(readItems(map(sent, 'done') ?? {}), list(own, 'blocks'));
  },
  order(sent, said, name) {
    const work = readWork(sent).find(({ id }) => id === name);
    assert.ok(work);
    // Its plugin does not know it any more, so nobody says that it is over.
    if (text(said, 'refused') !== undefined) return assert.equal(work.end, undefined);
    assert.equal(work.end, text(said, 'end'));
    assert.equal(work.text, text(said, 'text'));
    assert.equal(work.share, number(said, 'share'));
    assert.equal(work.canStop, flag(said, 'cancel') && text(said, 'end') === undefined);
  },
  import(sent, said) {
    const preview = map(sent, 'preview') ?? {};
    const own = map(said, 'preview') ?? {};
    assert.equal(text(preview, 'text'), text(own, 'text'));
    check(readItems(preview), list(own, 'blocks'));
  },
  export: (sent, said) => assert.deepEqual(at(sent, 'file'), at(said, 'file')),
  event(sent, said) {
    assert.ok(['changed', 'rows', 'gone'].includes(text(sent, 'news') ?? ''));
    assert.equal(text(sent, 'page'), text(said, 'page'));
  },
};

test('there_are_messages_of_1_0', () => {
  assert.ok(messages.some(({ name }) => name.startsWith('1.0/')));
});

for (const { name, function: asked, said, sent } of messages) {
  test(name, () => {
    const answer = decode(new Uint8Array(Buffer.from(sent, 'hex'))) as Fields;
    if (text(said, 'refused') !== undefined && asked !== 'order') return checkRefusal(answer, said);
    // The person in the game is asked, and has refused.
    if (text(said, 'ask') !== undefined) {
      const [saved] = asked === 'do' ? [] : readSaved(answer).results;
      return assert.ok(saved ? saved.result === 'refused' && saved.text : text(answer, 'refused'));
    }
    const one = checks[asked];
    assert.ok(one, `${asked}?`);
    one(answer, said, name);
  });
}
