import type { Field, Names, Value } from '../protocol.ts';
import { same, textOf } from '../values.ts';
import { choice, choices, threeWay } from './choice.tsx';
import type { FieldKind } from './kind.ts';
import { number } from './number.tsx';
import { madeObject, order, removedObject } from './objects.ts';
import { people } from './people.tsx';
import { onOff } from './switch.tsx';
import { longText, secret, text } from './text.tsx';

/** All kinds of fields. A new one is a file and a line here. */
export const fieldKinds: ReadonlyMap<string, FieldKind> = new Map([
  ['switch', onOff],
  ['three-way', threeWay],
  ['number', number],
  ['text', text],
  ['long-text', longText],
  ['choice', choice],
  ['choices', choices],
  ['people', people],
  ['secret', secret],
  ['order', order],
  ['make', madeObject],
  ['remove', removedObject],
]);

/** A field whose kind is not known here has none. */
export const kindOf = (field: Field): FieldKind | undefined => fieldKinds.get(field.kind);

const NOBODY: Names = new Map();

/** A value in words, for summaries. */
export function show(field: Field, value: Value | undefined, names: Names = NOBODY): string {
  if (field.none !== undefined && value !== undefined && same(value, field.none)) {
    return field.noneTitle ?? 'none';
  }
  if (value === undefined || value === null) return field.noneTitle ?? 'not set';
  return kindOf(field)?.show(field, value, names) ?? (textOf(value) || 'empty');
}

export function mistake(field: Field, value: Value): string | undefined {
  if (value === null || (field.none !== undefined && same(value, field.none))) return undefined;
  return kindOf(field)?.mistake?.(field, value);
}
