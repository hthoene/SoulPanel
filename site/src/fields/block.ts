import type { Value } from '../protocol.ts';
import { shapeOf } from '../read/parts.ts';
import { textOf } from '../values.ts';
import { t } from '../text.ts';
import { fieldKind, late } from './kind.ts';

/** A block of the game with its properties, `minecraft:oak_stairs[facing=north]`. */
export type BlockState = {
  readonly name: string;
  readonly properties: readonly (readonly [name: string, value: string])[];
};

/** `null`: a pattern of several blocks, or anything else that is typed. */
export function readState(value: Value): BlockState | null {
  const found =
    /^([a-z0-9_.:/-]*)(?:\[([a-z0-9_]+=[a-z0-9_]+(?:,[a-z0-9_]+=[a-z0-9_]+)*)?\])?$/.exec(
      textOf(value),
    );
  if (!found) return null;
  const [, name = '', all] = found;
  const properties = (all ?? '').split(',').flatMap((one) => {
    const [property, own] = one.split('=');
    return property && own ? [[property, own] as const] : [];
  });
  return { name, properties };
}

export const writeState = ({ name, properties }: BlockState): string =>
  properties.length ? `${name}[${properties.map((one) => one.join('=')).join(',')}]` : name;

export const blockState = fieldKind({
  read: (raw, base) => (['text', 'checked', 'id'].includes(shapeOf(raw).kind) ? base : null),
  show: (_, value) => textOf(value) || t('empty'),
  mistake: (_, value) => (textOf(value) ? undefined : t('This cannot be empty.')),
  start: () => '',
  Control: late(() => import('./block-view.tsx')),
});
