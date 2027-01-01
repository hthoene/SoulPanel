// What a plugin of a later version may send. This site shows it, changes only what it understands,
// and hands back the rest as it was.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newerPage } from '../src/demo/newer.ts';
import { readDrafts, writeDrafts } from '../src/drafts.ts';
import { kindOf, show } from '../src/fields/register.ts';
import { fieldsOf } from '../src/panel.ts';
import { closedOn } from '../src/screens/closed.ts';
import type { Block, Field, Item } from '../src/protocol.ts';
import { readStamped } from '../src/read/answers.ts';
import { readItem, readPage, TooMuch } from '../src/read/page.ts';
import { withTexts } from '../src/values.ts';
import { decode, encode } from '../src/wire/cbor.ts';
import type { Fields } from '../src/wire/news.ts';
import { talking, until } from './talking.ts';

const field = (raw: Fields) => readItem({ path: 'a', title: 'A', ...raw }) as Field;
const yesNo = { kind: 'field', shape: { kind: 'yes-no' } };

test('unknown_kinds_are_drawn_as_the_simpler_one_they_name', () => {
  const whole = { kind: 'whole', from: 0, to: 9 };
  assert.equal(field({ kind: 'dial', shape: whole }).kind, 'number');
  const second = { kind: 'hologram', else: { kind: 'field', shape: { kind: 'text' } } };
  assert.equal(field({ kind: 'orbit', title: 'Mine', else: second }).kind, 'text');
  assert.equal(field({ kind: 'orbit', title: 'Mine', else: second }).title, 'Mine');
});

test('shapes_and_blocks_with_fields_say_enough_to_be_drawn', () => {
  const list = { kind: 'list', of: { kind: 'weekday', else: { kind: 'word', words: [] } } };
  assert.equal(field({ kind: 'week', shape: { kind: 'days', else: list } }).kind, 'choices');
  const blocks = [{ ...yesNo, path: 'a' }];
  assert.equal(readItem({ kind: 'carousel', id: 'x', blocks }).kind, 'section');
  // Those of a button are no values of the page.
  assert.equal(readItem({ kind: 'button', id: 'x', blocks }).kind, 'unknown');
  const text = { kind: 'text' };
  assert.equal(field({ kind: 'vault', secret: true, shape: text }).kind, 'secret');
  assert.equal(field({ kind: 'long-text', secret: 'yes', shape: text }).kind, 'secret');
  const table = { kind: 'map', of: text };
  assert.equal(field({ kind: 'field', secret: true, shape: table }).kind, 'secret-parts');
  const secret = field({ kind: 'field', secret: true, shape: table });
  assert.equal(kindOf(secret)?.secret, true);
  // What is about to be saved is never named, but that it takes everything away is.
  assert.equal(show(secret, true), 'Is set');
  assert.equal(show(secret, { Harbor: 'key' }), 'a new one');
  assert.equal(show(secret, {}), 'empty');
});

test('a_secret_says_what_waits_also_where_its_owner_only_says_when_it_counts', () => {
  const read = (from: Fields) => {
    const { value, until, isUnclear = false } = readStamped({ version: '1', ...from });
    return [value, until, isUnclear];
  };
  const counts = 'restart';
  assert.deepEqual(read({ set: true }), [true, undefined, false]);
  assert.deepEqual(read({ set: false }), [null, undefined, false]);
  assert.deepEqual(read({ set: false, 'set-stored': true, counts }), [true, null, false]);
  assert.deepEqual(read({ set: true, 'set-stored': true, counts }), [true, true, false]);
  assert.deepEqual(read({ set: true, 'set-stored': false, counts }), [null, true, false]);
  assert.deepEqual(read({ set: false, counts }), [true, undefined, true]);
});

test('without_a_simpler_kind_it_is_shown_and_never_changed', () => {
  assert.equal(field({ kind: 'calendar', shape: { kind: 'week' } }).kind, 'unknown');
  assert.equal(field({ kind: 'field', shape: { kind: 'kelvin' } }).kind, 'unknown');
  assert.equal(kindOf(field({ kind: 'calendar' }))?.Control, undefined);
  const block = readItem({ kind: 'aquarium', id: 'fish', title: 'Fish' }) as Block;
  assert.deepEqual([block.kind, block.title], ['unknown', 'Fish']);
  const circle: Record<string, Fields[string]> = { kind: 'a', path: 'a' };
  circle.else = circle;
  assert.equal(readItem(circle).kind, 'unknown');
});

test('unknown_words_never_make_a_change_easier', () => {
  assert.equal(field(yesNo).mark, 'power');
  assert.equal(field({ ...yesNo, mark: 'power-3' }).mark, 'power');
  assert.equal(field({ ...yesNo, mark: 'normal' }).mark, 'normal');
  assert.equal(field({ ...yesNo, counts: 'next-full-moon' }).counts, 'unknown');
  // A condition that is not understood hides nothing.
  const when: Fields = { all: [{ field: 'b', is: [true] }, { moon: 'full' }] };
  assert.equal(field({ ...yesNo, when }).when, undefined);
});

test('parts_of_wrong_types_do_no_harm', () => {
  const broken: Fields = {
    object: 7,
    blocks: [null, 'x', { kind: [], path: 'p', shape: 3, else: 1 }],
  };
  const { object, items } = readPage(broken);
  assert.deepEqual([object, items.map(({ kind }) => kind)], [undefined, ['unknown']]);
  const proto = decode(encode({ kind: '__proto__', path: 'constructor' })) as Fields;
  assert.equal(readItem(proto).kind, 'unknown');
});

test('descriptions_beyond_the_limits_are_refused', () => {
  const blocks = Array.from({ length: 401 }, (_, index) => ({ ...yesNo, path: `p${index}` }));
  assert.throws(() => readPage({ blocks }), TooMuch);
  let deep: Fields = { kind: 'section', id: 'x', blocks: [] };
  for (let level = 0; level < 12; level++) deep = { kind: 'section', id: 'x', blocks: [deep] };
  assert.throws(() => readPage({ blocks: [deep] }), TooMuch);
});

test('entries_of_an_unknown_type_stay_in_a_list', () => {
  const holiday = { from: 'may', to: 'june' };
  assert.deepEqual(withTexts(['monday', holiday], ['sunday']), ['sunday', holiday]);
});

test('a_kept_change_brings_its_description_with_all_unknown_parts', () => {
  const known: Item = readItem({ ...yesNo, path: 'bell', mark: 'power-3', needle: 'gold' });
  const place = { plugin: 'timekeeper', page: 'hours' };
  const change = { place, home: place, where: 'Hours', field: known as Field };
  const written = writeDrafts(
    new Map([['x', { ...change, was: true, version: 'v1', value: false }]]),
  );
  assert.ok(written);
  const [draft] = readDrafts(decode(encode(written)) as Fields).values();
  assert.deepEqual([draft?.value, draft?.version, draft?.field.mark], [false, 'v1', 'power']);
  assert.equal(draft?.field.raw.needle, 'gold');
});

test('a_page_of_a_newer_plugin_is_read_and_saved', async () => {
  const { panel, server, type, state } = await talking((made) => made.on.add('newer'));
  const place = { plugin: 'timekeeper', page: 'hours' };
  await panel.load(place);
  const page = state().pages['timekeeper/hours'] ?? Object.values(state().pages)[0];
  assert.ok(page?.state === 'ready');
  const kinds = [...fieldsOf(page.answer, place).values()].map(({ kind }) => kind);
  assert.deepEqual(kinds, ['number', 'text', 'choices', 'switch', 'unknown', 'unknown', 'number']);
  assert.equal(page.answer.page.items.length, (newerPage.blocks as unknown[]).length);

  const holiday = { from: 'may', to: 'june' };
  type(place, 'days', withTexts(panel.valueOf(place, 'days'), ['friday']));
  await panel.save();
  await until('saved', () => state().drafts.size === 0);
  assert.deepEqual(panel.valueOf(place, 'days'), ['friday', holiday]);
  assert.equal(server.isOver, false);
});

test('a_page_with_buttons_does_not_say_that_nothing_can_be_changed', () => {
  const closed = (...blocks: Fields[]) =>
    closedOn({ page: readPage({ blocks }), can: new Set() }, { plugin: 'p', page: 'q' });
  const value = { ...yesNo, path: 'a', title: 'A', missing: 'edit' };
  const press = { kind: 'button', id: 'b', title: 'Load' };
  const inside = { kind: 'section', id: 's', title: 'S', blocks: [press] };
  assert.deepEqual(closed(value), { what: 'all', missing: 'edit' });
  assert.deepEqual(closed(value, { ...press, missing: 'do' }), { what: 'all', missing: 'edit' });
  assert.deepEqual(closed(value, inside), { what: 'values', missing: 'edit' });
  assert.equal(closed(inside), undefined);
});
