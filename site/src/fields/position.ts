import type { Field, Value } from '../protocol.ts';
import { flag, shapeOf } from '../read/parts.ts';
import { record, textOf } from '../values.ts';
import { number, t } from '../text.ts';
import { fieldKind, late } from './kind.ts';

/** `turned`: it also says where somebody looks. */
export type PositionField = Field & { readonly turned: boolean; readonly plain: boolean };

const isNumber = (value: Value | undefined) => typeof value === 'number' && Number.isFinite(value);

function show(_: unknown, value: Value): string {
  const { x, y, z, world } = record(value);
  const [a, b, c] = [x, y, z].map((one) =>
    typeof one === 'number' ? number(one, { maximumFractionDigits: 2 }) : '…',
  );
  const place = `${a} / ${b} / ${c}`;
  return textOf(world) ? t('{place} in {world}', { place, world: textOf(world) }) : place;
}

/** A place in a world: three numbers, the world, and where to look. */
export const position = fieldKind<PositionField>({
  read: (raw, base) =>
    shapeOf(raw).kind === 'position'
      ? { ...base, turned: flag(raw, 'turned'), plain: flag(raw, 'one-world') }
      : null,
  show,
  mistake: ({ plain, turned }, value) => {
    const { x, y, z, world, yaw, pitch } = record(value);
    if (![x, y, z].every(isNumber)) return t('X, Y and Z are numbers.');
    if (!plain && textOf(world) === '') return t('Type the world, such as minecraft:overworld.');
    const angles = [yaw, pitch].filter((one) => one !== undefined && one !== null);
    if (turned && !angles.every(isNumber)) return t('Both angles are numbers.');
    return undefined;
  },
  start: () => ({}),
  wide: true,
  Control: late(() => import('./position-view.tsx')),
});
