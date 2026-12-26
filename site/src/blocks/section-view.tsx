import { Card } from '@slop2gether/react/card';
import { Disclosure } from '@slop2gether/react/disclosure';
import { use } from 'react';
import { usePart } from '../panel.ts';
import { isField, type Item } from '../protocol.ts';
import { sectionId } from '../parts/section-id.ts';
import { flag } from '../read/parts.ts';
import { keyOf } from '../values.ts';
import { Items } from './item.tsx';
import type { BlockProps } from './kind.ts';
import type { HoldingBlock } from './layout.ts';
import { blockKinds, fieldsIn } from './register.ts';
import { InCard, InChapter } from './shown.tsx';

const isApart = (item: Item): boolean =>
  !isField(item) && blockKinds.get(item.kind)?.apart === true;

/** Fields stand in rows, and what is between them in the same order. */
function runsOf(items: readonly Item[]): readonly (readonly Item[])[] {
  const runs: Item[][] = [];
  for (const item of items) {
    const last = runs.at(-1);
    if (last?.[0] && isField(last[0]) && isField(item)) last.push(item);
    else runs.push([item]);
  }
  return runs;
}

/** It has nothing of its own, and is only the heading of others. */
export const holdsSections = ({ items }: HoldingBlock): boolean =>
  items.length > 0 && items.every((item) => !isField(item) && item.kind === 'section');

export function SectionView({ block, can, ...where }: BlockProps<HoldingBlock>) {
  const id = sectionId(block);
  const isInside = use(InCard);
  const isBelow = use(InChapter);
  const isFolded = flag(block.raw, 'folded');
  const isChanged = usePart(
    ({ drafts }) =>
      isFolded && fieldsIn(block).some(({ path }) => drafts.has(keyOf(where.place, path))),
  );
  // What is too large for a card has its own look, and stands below.
  const apart = block.items.filter(isApart);
  const inside = runsOf(block.items.filter((item) => !isApart(item))).map((run, index) =>
    run[0] && isField(run[0]) ? (
      <div key={index} className="sp-fields">
        <Items items={run} can={can} {...where} />
      </div>
    ) : (
      <Items key={index} items={run} can={can} {...where} />
    ),
  );
  const help = block.help && <p className="sp-help">{block.help}</p>;
  if (isFolded) {
    return (
      <Disclosure id={id} className="sp-folded" summary={block.title} dirty={isChanged}>
        <InCard value={true}>
          {help}
          {inside}
          <Items items={apart} can={can} {...where} />
        </InCard>
      </Disclosure>
    );
  }
  if (isInside) {
    return (
      <div id={id} className="sp-show sp-group" role="group" aria-label={block.title}>
        {block.title && <h3>{block.title}</h3>}
        {help}
        {inside}
        <Items items={apart} can={can} {...where} />
      </div>
    );
  }
  if (block.title && holdsSections(block)) {
    return (
      <section id={id} className="sp-chapter" aria-labelledby={`${id}-title`}>
        <h2 id={`${id}-title`}>{block.title}</h2>
        {help}
        <InChapter value={true}>
          <Items items={block.items} can={can} {...where} />
        </InChapter>
      </section>
    );
  }
  const card = (
    <InCard value={true}>
      {help}
      {inside}
    </InCard>
  );
  return (
    <>
      {block.title ? (
        <Card
          id={id}
          className="sp-section"
          heading={block.title}
          headingAs={isBelow ? 'h3' : 'h2'}
        >
          {card}
        </Card>
      ) : (
        <div id={id} className="s2g-card sp-section sp-untitled">
          {card}
        </div>
      )}
      <Items items={apart} can={can} {...where} />
    </>
  );
}
