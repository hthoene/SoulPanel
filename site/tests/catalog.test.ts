// Each kind of field and block has an example, and each example is what it says.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fields } from '../src/demo/catalog/examples.ts';
import { editors, mistake, show } from '../src/fields/register.ts';
import { isField } from '../src/protocol.ts';
import { readItem } from '../src/read/page.ts';

/** Drawn by the block that owns the objects, as a part of it. */
const PARTS = ['order', 'make', 'remove'];

test('every_kind_of_field_has_an_example', () => {
  const shown = new Set(fields.map(({ kind }) => kind));
  for (const kind of editors.keys()) assert.ok(shown.has(kind) || PARTS.includes(kind), kind);
});

test('examples_are_read_as_their_kind_and_their_values_fit', () => {
  for (const { kind, also, block, value, typed, theirs, wrong } of fields) {
    const name = `${kind} ${also ?? ''}`;
    const field = readItem(block);
    assert.ok(isField(field), name);
    assert.equal(field.kind, kind, name);
    const good = [value, typed, theirs].filter((one) => one !== undefined && one !== true);
    for (const one of good) {
      if (one !== null) assert.equal(mistake(field, one), undefined, name);
      assert.notEqual(show(field, one), '', name);
    }
    if (wrong !== undefined) assert.ok(mistake(field, wrong), `${name}: ${show(field, wrong)}`);
  }
});
