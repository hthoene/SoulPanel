import type { NumberField } from '../fields/number.ts';
import { isOrder, type OrderField } from '../fields/objects.ts';
import type { Block, Field, Noun } from '../protocol.ts';
import { isField } from '../protocol.ts';
import { given, readNoun, text } from '../read/parts.ts';
import { t } from '../text.ts';
import { blockKind, heavy } from './kind.ts';

export type OrderedTableBlock = Block & {
  readonly noun: Noun;
  /** What a group is called. */
  readonly groupNoun: Noun;
  readonly order: OrderField;
  readonly fields: readonly NumberField[];
  /** The path whose options are the objects that can be added. */
  readonly add?: string;
  readonly empty?: string;
};

const isNumber = (field: Field): field is NumberField => field.kind === 'number';

/**
 * Objects in groups with an order of their own, edited in the row. All rows come at once, so it is
 * for at most 500; larger ones name a `table` in `else`.
 */
export const orderedTable = blockKind<OrderedTableBlock>({
  read: (raw, base, read) => {
    const [order] = read(raw, 'order').filter(isField).filter(isOrder);
    const cells = read(raw, 'blocks');
    const fields = cells.filter(isField).filter(isNumber);
    // A cell of another kind would vanish without a word; the simpler block can show it.
    if (!order?.groups.length || fields.length < cells.length) return null;
    return {
      ...base,
      order,
      fields,
      noun: readNoun(raw, 'noun', { one: t('entry'), many: t('entries') }),
      groupNoun: readNoun(raw, 'group-noun', { one: t('group'), many: t('groups') }),
      ...given({ add: text(raw, 'add'), empty: text(raw, 'empty') }),
    };
  },
  items: ({ order, fields }) => [order, ...fields],
  apart: true,
  ...heavy(() => import('./ordered-table-view.tsx')),
});
