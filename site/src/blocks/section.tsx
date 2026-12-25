import { Card } from '@slop2gether/react/card';
import { type Block, isField, type Item } from '../protocol.ts';
import { Items } from './item.tsx';
import { blockKind, type BlockProps } from './kind.ts';

type SectionBlock = Block & { readonly items: readonly Item[] };

function Section({ block, can, ...where }: BlockProps<SectionBlock>) {
  // Fields stand in rows of one card, other blocks have their own look.
  const rows = block.items.filter(isField);
  const others = block.items.filter((item) => !isField(item));
  return (
    <>
      <Card id={block.id} className="sp-section" heading={block.title} headingAs="h2">
        {block.help && <p className="sp-help">{block.help}</p>}
        {rows.length > 0 && (
          <div className="sp-fields">
            <Items items={rows} can={can} {...where} />
          </div>
        )}
      </Card>
      <Items items={others} can={can} {...where} />
    </>
  );
}

/** What belongs together, with its title. */
export const section = blockKind<SectionBlock>({
  read: (raw, base, read) => ({ ...base, items: read(raw, 'blocks') }),
  items: ({ items }) => items,
  Draw: Section,
});
