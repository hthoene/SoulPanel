import type { Value } from '../protocol.ts';
import { items, nameOf, same, texts } from '../values.ts';
import { shapeOf } from '../read/parts.ts';
import { early, fieldKind } from './kind.ts';
import { t } from '../text.ts';

const has = (list: readonly Value[], one: Value) => list.some((other) => same(one, other));

/** Players and groups. Two people can add one each at the same time, so single entries are sent. */
export const people = fieldKind({
  read: (raw, base) => {
    const { kind, shape } = shapeOf(raw);
    return kind === 'list' && shapeOf(shape, 'of').kind === 'player' ? base : null;
  },
  show: (_, value, names) =>
    texts(value)
      .map((one) => nameOf(one, names))
      .join(', ') || t('nobody'),
  join: (was, mine, now) => {
    const [old, wanted, present] = [items(was), items(mine), items(now)];
    return [
      ...present.filter((one) => has(wanted, one) || !has(old, one)),
      ...wanted.filter((one) => !has(old, one) && !has(present, one)),
    ];
  },
  parts: (was, mine) => ({
    add: items(mine).filter((one) => !has(items(was), one)),
    take: items(was).filter((one) => !has(items(mine), one)),
  }),
  start: () => [],
  wide: true,
  Control: early((all) => all.PeopleControl),
});
