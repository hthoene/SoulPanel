import assert from 'node:assert/strict';
import { test } from 'node:test';
import { move, moves, rebase, undoMove } from '../src/order.ts';

const before = { ores: ['coal', 'iron', 'gold', 'diamond'], wood: ['oak', 'birch'] };

test('a_dragged_object_is_one_move', () => {
  const after = move(before, ['diamond'], 'ores', null);
  assert.deepEqual(after.ores, ['diamond', 'coal', 'iron', 'gold']);
  assert.deepEqual(moves(before, after), [
    {
      id: 'diamond',
      from: { group: 'ores', place: 4 },
      to: { group: 'ores', place: 1 },
      behind: null,
    },
  ]);
});

test('several_objects_move_together_behind_one_of_them', () => {
  const after = move(before, ['iron', 'gold'], 'ores', 'gold');
  assert.deepEqual(after, before);
  assert.deepEqual(move(before, ['iron', 'diamond'], 'wood', 'oak').wood, [
    'oak',
    'iron',
    'diamond',
    'birch',
  ]);
});

test('taking_one_move_back_leaves_the_others', () => {
  const both = move(move(before, ['diamond'], 'ores', null), ['coal'], 'wood', 'birch');
  assert.deepEqual(undoMove(before, both, 'coal'), {
    ores: ['coal', 'diamond', 'iron', 'gold'],
    wood: ['oak', 'birch'],
  });
});

test('moves_are_repeated_on_an_order_somebody_else_has_changed', () => {
  const mine = move(before, ['diamond'], 'ores', null);
  const theirs = move(before, ['iron'], 'wood', 'oak');
  assert.deepEqual(rebase(before, mine, theirs), {
    ores: ['diamond', 'coal', 'gold'],
    wood: ['oak', 'iron', 'birch'],
  });
});

test('random_orders_are_reached_by_their_moves', () => {
  let seed = 7;
  const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
  for (let round = 0; round < 500; round++) {
    const from = { a: ['1', '2', '3', '4', '5', '6'], b: ['7', '8', '9'], c: [] as string[] };
    let to: Readonly<Record<string, readonly string[]>> = from;
    for (let step = 0; step < 4; step++) {
      const group = ['a', 'b', 'c'][random(3)] ?? 'a';
      const id = String(1 + random(9));
      const rest = (to[group] ?? []).filter((other) => other !== id);
      to = move(to, [id], group, rest[random(rest.length + 1)] ?? null);
    }
    assert.deepEqual(rebase(from, to, from), to, `round ${round}`);
    assert.ok(moves(from, to).length <= 4, `round ${round}`);
  }
});
