import type { Field, Names, Stamped, Value } from '../protocol.ts';
import { at } from '../read/parts.ts';
import { same, textOf } from '../values.ts';
import type { Fields } from '../wire/news.ts';
import { area } from './area.ts';
import { blockState } from './block.ts';
import { choice, choices, threeWay } from './choice.ts';
import { code } from './code.ts';
import { color } from './color.ts';
import { date } from './date.ts';
import { duration } from './duration.ts';
import { type FieldKind, fileOf } from './kind.ts';
import { list } from './list.ts';
import { mcText } from './mc-text.ts';
import { named } from './named.ts';
import { number } from './number.ts';
import { madeObject, order, removedObject } from './objects.ts';
import { people } from './people.ts';
import { position } from './position.ts';
import { range } from './range.ts';
import { record } from './record.ts';
import { rules } from './rules.ts';
import { secretParts } from './secret-parts.ts';
import { slider } from './slider.ts';
import { onOff } from './switch.ts';
import { tableOfValues } from './table-of-values.ts';
import { longText, secret, text } from './text.ts';
import { t } from '../text.ts';
import type { Separate } from '../separate.ts';

/** Everything that edits a value. A new one is a file and a line here. */
export const editors: ReadonlyMap<string, FieldKind> = new Map([
  ['switch', onOff],
  ['number', number],
  ['slider', slider],
  ['range', range],
  ['duration', duration],
  ['date', date],
  ['time', date],
  ['date-time', date],
  ['choice', choice],
  ['choices', choices],
  ['three-way', threeWay],
  ['people', people],
  ['area', area],
  ['position', position],
  ['color', color],
  ['mc-text', mcText],
  ['text', text],
  ['long-text', longText],
  ['code', code],
  ['secret', secret],
  ['secret-parts', secretParts],
  ['block', blockState],
  ['named', named],
  ['rules', rules],
  ['list', list],
  ['record', record],
  ['table-of-values', tableOfValues],
  ['order', order],
  ['make', madeObject],
  ['remove', removedObject],
]);

/** For a plain `field`: the first of these that knows the shape of the value. */
const BY_SHAPE = [
  'switch',
  'number',
  // Before the choices, since people are proposed as well.
  'people',
  'choice',
  'choices',
  'area',
  'position',
  'color',
  'mc-text',
  'text',
  'named',
  'list',
  'record',
  'table-of-values',
];

/** For a secret, whatever the kind of its block. */
const SECRETS = ['secret', 'secret-parts'];

/**
 * Kinds of blocks that ask for an editor, with the ones to try. If none of them fits the shape, the
 * field is read as a plain one.
 */
const HINTS: ReadonlyMap<string, readonly string[]> = new Map<string, readonly string[]>([
  ['long-text', ['mc-text', 'long-text']],
  // What stands in a text of its own is searched for by its name.
  ...['item', 'entity', 'biome', 'sound', 'enchantment', 'group', 'permission'].map(
    (kind) => [kind, ['choice', 'named']] as const,
  ),
  ...[
    'slider',
    'range',
    'duration',
    'date',
    'time',
    'date-time',
    'three-way',
    'code',
    'block',
    'rules',
    'order',
    'make',
    'remove',
  ].map((kind) => [kind, [kind]] as const),
]);

/** Finds what edits a value. The kind of the field is its name from then on. */
export function readField(kind: string, raw: Fields, base: Field): Field | null {
  // Whatever else it says: a secret is never treated as something that can be shown.
  const isSecret = (at(raw, 'secret') ?? false) !== false;
  const names = isSecret ? SECRETS : kind === 'field' ? BY_SHAPE : (HINTS.get(kind) ?? []);
  for (const name of names) {
    const field = editors.get(name)?.read(raw, { ...base, kind: name });
    if (field) return field;
  }
  return null;
}

/** A field whose kind is not known here has none. */
export const kindOf = (field: Field): FieldKind | undefined => editors.get(field.kind);

/** The files that are still missing to draw these fields. */
export function missingFor(fields: Iterable<Field>): ReadonlySet<Separate<unknown>> {
  const missing = new Set<Separate<unknown>>();
  const look = (field: Field) => {
    const kind = kindOf(field);
    const file = fileOf(kind);
    if (file && !file.ready()) missing.add(file);
    kind?.inner?.(field).forEach(look);
  };
  for (const field of fields) {
    // What cannot be changed is shown as text.
    if (field.missing === undefined && field.mark !== 'locked') look(field);
  }
  return missing;
}

/** Whether it needs the whole width, whatever its owner says about the room for it. */
export function isWide(field: Field): boolean {
  const { wide = false } = kindOf(field) ?? {};
  return typeof wide === 'function' ? wide(field) : wide;
}

/** Whether another one can stand beside it. */
export const isHalf = (field: Field): boolean => field.size === 'half' && !isWide(field);

const NOBODY: Names = new Map();

/** A value in words, for summaries. */
export function show(field: Field, value: Value | undefined, names: Names = NOBODY): string {
  if (field.none !== undefined && value !== undefined && same(value, field.none)) {
    return field.noneTitle ?? t('none');
  }
  if (value === undefined || value === null) return field.noneTitle ?? t('not set');
  return kindOf(field)?.show(field, value, names) ?? (textOf(value) || t('empty'));
}

/** The same for a value of the server or a change of it, which may leave it to what stands above. */
export function showOwn(
  field: Field,
  value: Value | undefined,
  now: Stamped | undefined,
  names: Names = NOBODY,
): string {
  return (value ?? null) === null && now?.above !== undefined
    ? t('{value}, from above', { value: show(field, now.above, names) })
    : show(field, value, names);
}

export function mistake(field: Field, value: Value): string | undefined {
  if (value === null) return field.optional ? undefined : t('This cannot be empty.');
  if (field.none !== undefined && same(value, field.none)) return undefined;
  return kindOf(field)?.mistake?.(field, value);
}
