import { blockKinds } from '../blocks/register.ts';
import type { ButtonBlock } from '../blocks/button.ts';
import type { ImportBlock } from '../blocks/files.ts';
import type { TableBlock } from '../blocks/table.ts';
import { fieldsOf } from '../panel.ts';
import { type Block, isField, type Item, type PageAnswer, type Place } from '../protocol.ts';

/** All blocks among these, however deep they lie. */
export const blocksIn = (items: readonly Item[]): readonly Block[] =>
  items.flatMap((item) =>
    isField(item) ? [] : [item, ...blocksIn(blockKinds.get(item.kind)?.items?.(item) ?? [])],
  );

function canPress(block: Block): boolean {
  switch (block.kind) {
    case 'button':
    case 'steps':
    case 'import':
      return !(block as ButtonBlock | ImportBlock).missing && block.raw.mark !== 'locked';
    case 'table':
      return (block as TableBlock).chosen.some(canPress);
    default:
      return false;
  }
}

/**
 * What of a page somebody cannot change: `all`, or only its `values` while other things can be done
 * there. A list counts together with what stands on the page of one of its objects.
 */
export function closedOn(
  answer: Pick<PageAnswer, 'page' | 'can'>,
  place: Place,
): { readonly what: 'all' | 'values'; readonly missing?: string } | undefined {
  const { page, can } = answer;
  if (can.has('change')) return undefined;
  const { object } = page;
  const parts = place.object === undefined ? [page, ...(object ? [object] : [])] : [object ?? page];
  const blocks = blocksIn(parts.flatMap(({ items, aside }) => [...items, ...aside]));
  const fields = [...fieldsOf(answer, place).values()];
  if (place.object === undefined && object) {
    fields.push(...fieldsOf(answer, { ...place, object: '' }).values());
  }
  const canDo = can.has('make') || can.has('remove') || blocks.some(canPress);
  if (canDo && !fields.length) return undefined;
  const missing = fields.find((field) => field.missing)?.missing;
  return { what: canDo ? 'values' : 'all', ...(missing && { missing }) };
}
