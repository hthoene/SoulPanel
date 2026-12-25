// Objects people put in order: which numbers change, and what becomes of a move until it is saved.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arranged, type ByHand } from '../src/by-hand.ts';
import type { NumberField } from '../src/fields/number.tsx';
import { move } from '../src/order.ts';
import { fieldsOf } from '../src/panel.ts';
import { numbersFor } from '../src/places.ts';
import { keyOf } from '../src/values.ts';
import { talking, until } from './talking.ts';

const place = { plugin: 'shop', page: 'stalls' };
const signal = new AbortController().signal;

/** Slots with these numbers of the server, in the order of `ids`; `ids[at]` was moved. */
const slots = (ids: readonly number[], had: readonly (number | null)[], at: number) =>
  ids.map((id, index) => ({ number: had[id] ?? null, place: id, moved: index === at }));

test('a_move_changes_as_few_numbers_as_possible', () => {
  const whole = { from: 0, to: 100, decimals: 0 };
  assert.deepEqual(numbersFor(slots([2, 0, 1], [10, 20, 30], 0), whole), [5, 10, 20]);
  assert.deepEqual(numbersFor(slots([1, 2, 0], [10, 20, 30], 2), whole), [20, 30, 40]);
  // Without a gap one neighbour makes room.
  assert.deepEqual(numbersFor(slots([0, 3, 1, 2], [1, 2, 3, 4], 1), whole), [0, 1, 2, 3]);
  // The same number twice is no mistake as long as nothing has to go between them.
  assert.deepEqual(numbersFor(slots([2, 0, 1], [10, 10, 20], 0), whole), [5, 10, 10]);
  assert.equal(numbersFor(slots([2, 0, 1], [0, 1, 1], 0), { from: 0, to: 1, decimals: 0 }), null);
});

test('random_orders_get_numbers_that_rise', () => {
  let seed = 5;
  const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
  for (let round = 0; round < 2000; round++) {
    const had = Array.from({ length: 1 + random(9) }, () => random(14)).sort((a, b) => a - b);
    const ids = had.map((_, index) => index);
    const [id = 0] = ids.splice(random(ids.length), 1);
    const at = random(ids.length + 1);
    ids.splice(at, 0, id);
    const got = numbersFor(slots(ids, had, at), { from: 0, to: 20, decimals: 0 });
    assert.ok(got, `round ${round}`);
    got.forEach((value, index) => {
      const [own, before] = [value ?? -1, got[index - 1] ?? -1];
      const isOld = own === had[ids[index] ?? 0] && (ids[index - 1] ?? 0) < (ids[index] ?? 0);
      assert.ok(own > before || (own === before && isOld), `round ${round}: ${got.join()}`);
      assert.ok(own >= 0 && own <= 20, `round ${round}: ${got.join()}`);
    });
  }
});

async function market() {
  const all = await talking();
  const { panel, session } = all;
  await panel.load(place);
  const query = { search: '', where: {}, sort: [], page: 1, size: 100 };
  const { rows } = await session.list(place, 'stalls', query, signal);
  panel.takeRows(place, rows);
  const page = panel.state.pages[keyOf(place)];
  assert.ok(page?.state === 'ready');
  const fields = fieldsOf(page.answer, { ...place, object: '' });
  const [number, within] = [fields.get('place') as NumberField, fields.get('street')];
  assert.ok(within);
  const noun = { one: 'stall', many: 'stalls' };
  const list: ByHand = { place, noun, number, within, rows, groups: [] };
  const put = (id: string, group: string, behind: string | null) =>
    panel.arrange(list, move(arranged(list, panel.state).after, [id], group, behind), [id]);
  const told = () => panel.entries().map(({ draft, was, now }) => [draft.where, was, now]);
  const order = (group: string) => arranged(list, panel.state).after[group]?.slice(0, 4);
  return { ...all, list, put, told, order };
}

test('a_move_is_one_change_in_words_and_can_be_undone', async () => {
  const { panel, put, told, order } = await market();
  put('butcher', '=food', 'bakery');
  put('shears-and-shovels', '=tools', null);
  put('fishmonger', '=tools', 'smithy');
  assert.deepEqual(told(), [
    ['Butcher', '6 in Food', '2 in Food'],
    ['Shears and shovels', '4 in Tools', '1 in Tools'],
    ['Fishmonger', '2 in Food', '3 in Tools'],
  ]);
  panel.entries()[1]?.undo();
  assert.deepEqual(order('=tools'), ['smithy', 'fishmonger', 'old-anvil', 'rods-and-hooks']);
  panel.entries()[1]?.undo();
  panel.entries()[0]?.undo();
  assert.equal(panel.state.drafts.size, 0);
});

test('a_saved_move_is_what_the_server_lists', async () => {
  const { panel, session, put, state } = await market();
  put('butcher', '=tools', 'smithy');
  await panel.save();
  assert.deepEqual([state().outcome?.saved, state().drafts.size], [['Shop'], 0]);
  const query = { search: '', where: { street: 'tools' }, sort: [], page: 1, size: 3 };
  const { rows } = await session.list(place, 'stalls', query, signal);
  assert.deepEqual(
    rows.map(({ id }) => id),
    ['smithy', 'butcher', 'old-anvil'],
  );
});

test('two_who_move_the_same_have_to_decide', async () => {
  const { panel, server, put } = await market();
  put('butcher', '=tools', null);
  server.changeFromOutside({ ...place, object: 'butcher' }, { place: 15 }, 'Steve');
  await until('the conflict', () => panel.entries()[0]?.issue === 'conflict');
  const [entry] = panel.entries();
  assert.deepEqual([entry?.now, entry?.theirWords], ['1 in Tools', '2 in Food']);
  panel.keepMine(entry?.key ?? '');
  assert.equal(panel.entries()[0]?.issue, undefined);
  panel.undo(entry?.key ?? '');
  assert.equal(panel.state.drafts.size, 0);
});
