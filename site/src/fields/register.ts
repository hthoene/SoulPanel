import type { Field, Names, Value } from '../protocol.ts';
import { at } from '../read/parts.ts';
import { same, textOf } from '../values.ts';
import type { Fields } from '../wire/news.ts';
import { area } from './area.tsx';
import { choice, choices, threeWay } from './choice.tsx';
import type { FieldKind } from './kind.ts';
import { number } from './number.tsx';
import { madeObject, order, removedObject } from './objects.ts';
import { people } from './people.tsx';
import { onOff } from './switch.tsx';
import { longText, secret, text } from './text.tsx';
import { t } from '../text.ts';

/** Everything that edits a value. A new one is a file and a line here. */
const editors: ReadonlyMap<string, FieldKind> = new Map([
  ['switch', onOff],
  ['number', number],
  ['choice', choice],
  ['choices', choices],
  ['people', people],
  ['area', area],
  ['text', text],
  ['secret', secret],
  ['three-way', threeWay],
  ['long-text', longText],
  ['order', order],
  ['make', madeObject],
  ['remove', removedObject],
]);

/** For a plain `field`: the first of these that knows the shape of the value. */
const BY_SHAPE = ['switch', 'number', 'choice', 'choices', 'people', 'area', 'text'];

/** Kinds of blocks that ask for an editor. Its `null` means that the shape does not fit it. */
const HINTS: ReadonlyMap<string, string> = new Map([
  ['three-way', 'three-way'],
  ['long-text', 'long-text'],
  ['code', 'long-text'],
  ['order', 'order'],
  ['make', 'make'],
  ['remove', 'remove'],
]);

/** Finds what edits a value. The kind of the field is its name from then on. */
export function readField(kind: string, raw: Fields, base: Field): Field | null {
  // Whatever else it says: a secret is never treated as something that can be shown.
  const isSecret = (at(raw, 'secret') ?? false) !== false;
  const hint = HINTS.get(kind);
  const names = isSecret ? ['secret'] : kind === 'field' ? BY_SHAPE : hint ? [hint] : [];
  for (const name of names) {
    const field = editors.get(name)?.read(raw, { ...base, kind: name });
    if (field) return field;
  }
  return null;
}

/** A field whose kind is not known here has none. */
export const kindOf = (field: Field): FieldKind | undefined => editors.get(field.kind);

const NOBODY: Names = new Map();

/** A value in words, for summaries. */
export function show(field: Field, value: Value | undefined, names: Names = NOBODY): string {
  if (field.none !== undefined && value !== undefined && same(value, field.none)) {
    return field.noneTitle ?? t('none');
  }
  if (value === undefined || value === null) return field.noneTitle ?? t('not set');
  return kindOf(field)?.show(field, value, names) ?? (textOf(value) || t('empty'));
}

export function mistake(field: Field, value: Value): string | undefined {
  if (value === null) return field.optional ? undefined : t('This cannot be empty.');
  if (field.none !== undefined && same(value, field.none)) return undefined;
  return kindOf(field)?.mistake?.(field, value);
}
