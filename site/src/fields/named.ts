import type { Field, Value } from '../protocol.ts';
import { shapeOf, text } from '../read/parts.ts';
import type { Fields } from '../wire/news.ts';
import { nameOf, textOf } from '../values.ts';
import { early, fieldKind } from './kind.ts';
import { readText } from './text.ts';
import { t } from '../text.ts';

/** `of`: what it is a name of, as the question `names` calls it. */
export type NamedField = Field & { readonly of: string };

const ID = /^([a-z0-9_.-]+:)?[a-z0-9_./-]+$/;
const NODE = /^[a-z0-9_*-]+(\.[a-z0-9_*-]+)*$/i;

/** Whether something could be a name of this kind. Only the owner knows if there is such a one. */
export function wrong(of: string, name: string): string | undefined {
  if (!name) return t('This cannot be empty.');
  if (of === 'player') return undefined;
  if (of === 'permission') {
    return NODE.test(name)
      ? undefined
      : t('Type a right such as {example}.', { example: 'shop.sell' });
  }
  if (of === 'group') return /\s/.test(name) ? t('A group has no spaces in its name.') : undefined;
  if (ID.test(name)) return undefined;
  const example =
    of === 'world'
      ? 'minecraft:overworld'
      : of === 'item' || of === 'block'
        ? 'minecraft:stone'
        : 'minecraft:…';
  return t('Type a name of the game such as {example}.', { example });
}

/** Kinds that say for a plain text what it is a name of. */
const HINTS = ['group', 'permission', 'biome', 'entity', 'sound', 'enchantment', 'item', 'block'];

function read(raw: Fields, base: Field): NamedField | null {
  const { kind, shape } = shapeOf(raw);
  const hint = text(raw, 'kind') ?? '';
  if (kind === 'id') {
    return { ...base, of: text(shape, 'registry') ?? (HINTS.includes(hint) ? hint : 'id') };
  }
  if (kind === 'world' || kind === 'player') return { ...base, of: kind };
  return HINTS.includes(hint) && readText(raw, base) ? { ...base, of: hint } : null;
}

/** Something the game or the server knows by a name: an item, a world, a player, a group. */
export const named = fieldKind<NamedField>({
  read,
  show: (_, value: Value, names) => nameOf(textOf(value), names) || t('empty'),
  mistake: ({ of }, value) => wrong(of, textOf(value)),
  start: () => '',
  Control: early((all) => all.NamedControl),
});
