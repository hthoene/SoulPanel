import { Card } from '@slop2gether/react/card';
import { Suspense } from 'react';
import { FieldRow } from '../fields/row.tsx';
import type { Where } from '../fields/use-field.ts';
import { usePanel, usePart } from '../panel.ts';
import { Boundary } from '../parts/boundary.tsx';
import { isField, type Item, type Verb } from '../protocol.ts';
import { Shape } from './shape.tsx';
import { blockKinds } from './register.ts';
import { t } from '../text.ts';

/** Draws the parts of a page or of a block, of whatever kind they are. */
export function Items({
  items,
  can,
  bare,
  ...where
}: Where & {
  readonly items: readonly Item[];
  readonly can: ReadonlySet<Verb>;
  readonly bare?: boolean;
}) {
  return items.map((item) => (
    <ItemView
      key={isField(item) ? `field ${item.path}` : `block ${item.id}`}
      item={item}
      can={can}
      {...where}
      {...(bare !== undefined && { bare })}
    />
  ));
}

function ItemView({
  item,
  can,
  bare,
  ...where
}: Where & {
  readonly item: Item;
  readonly can: ReadonlySet<Verb>;
  readonly bare?: boolean;
}) {
  const panel = usePanel();
  const isShown = usePart(() => panel.isShown(item, where.place));
  if (!isShown) return null;
  if (isField(item)) {
    return (
      <Boundary title={item.title}>
        <FieldRow
          {...where}
          field={item}
          bare={bare ?? item.default === undefined}
          fixed={!can.has('change')}
        />
      </Boundary>
    );
  }
  const kind = blockKinds.get(item.kind);
  if (!kind) {
    return (
      <Card heading={item.title || t('Not shown here')} headingAs="h2">
        {item.help && <p className="sp-help">{item.help}</p>}
        <p>{t('This part of the page needs a newer SoulPanel site. Nothing in it is changed.')}</p>
      </Card>
    );
  }
  return (
    <Boundary title={item.title}>
      <Suspense fallback={<Shape />}>
        <kind.Draw {...where} block={item} can={can} />
      </Suspense>
    </Boundary>
  );
}
