import { rebase } from '../order.ts';
import type { Field, Option } from '../protocol.ts';
import { readOptions } from '../read/parts.ts';
import type { Fields } from '../wire/news.ts';
import { arrangement } from '../values.ts';
import { fieldKind } from './kind.ts';
import { t } from '../text.ts';

/**
 * Changes of whole objects. They are collected, kept and undone like those of fields, but drawn by
 * the block that owns the objects.
 */

export type OrderField = Field & { readonly groups: readonly Option[] };

/** The paths of a new object and of a removed one, which no plugin has. */
export const NEW = '@new';
export const REMOVED = '@removed';

export const isOrder = (field: Field): field is OrderField => field.kind === 'order';

const own = (kind: string, path: string, title: string): Field => {
  const raw: Fields = { kind, path, title, mark: 'normal' };
  return {
    kind,
    path,
    title,
    mark: 'normal',
    counts: 'now',
    proposes: false,
    optional: false,
    was: [],
    raw,
  };
};
export const make = own('make', NEW, 'New');
export const removal = own('remove', REMOVED, 'Removed');

export const order = fieldKind<OrderField>({
  read: (raw, base) => ({ ...base, groups: readOptions(raw, 'groups') }),
  show: () => t('another order'),
  join: (was, mine, now) => rebase(arrangement(was), arrangement(mine), arrangement(now)),
});

export const madeObject = fieldKind({ read: (_, base) => base, show: () => t('new') });
export const removedObject = fieldKind({ read: (_, base) => base, show: () => t('removed') });
