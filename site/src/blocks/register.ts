import { type Block, type Field, isField } from '../protocol.ts';
import { button, steps } from './button.ts';
import { exportBlock, importBlock } from './files.ts';
import { flags } from './flags.ts';
import { type BlockKind, heavyShow, shows } from './kind.ts';
import { columns, section, tabs } from './layout.ts';
import { map } from './map.ts';
import { orderedTable } from './ordered-table.ts';
import { beside, cards, table } from './table.ts';
import { tree } from './tree.ts';

/** All kinds of blocks. A new one is a file and a line here. */
export const blockKinds: ReadonlyMap<string, BlockKind> = new Map([
  ['section', section],
  ['tabs', tabs],
  ['columns', columns],
  ['flags', flags],
  ['table', table],
  ['ordered-table', orderedTable],
  ['cards', cards],
  ['tree', tree],
  ['master-detail', beside],
  ['map', map],
  ['button', button],
  ['steps', steps],
  ['import', importBlock],
  ['export', exportBlock],
  ['progress', shows((all) => all.ProgressView)],
  ['text', shows((all) => all.TextView)],
  ['notice', shows((all) => all.NoticeView)],
  ['facts', shows((all) => all.FactsView)],
  ['link', shows((all) => all.LinkView)],
  ['badge', shows((all) => all.BadgeView)],
  ['metric', shows((all) => all.MetricView)],
  ['meter', shows((all) => all.MeterView)],
  ['chart', heavyShow(() => import('./chart-view.tsx'))],
  ['log', heavyShow(() => import('./log-view.tsx'))],
  ['picture', heavyShow(() => import('./picture-view.tsx'))],
  ['preview', heavyShow(() => import('./preview-view.tsx'))],
  ['part-of-page', shows((all) => all.PartOfPage)],
]);

/** All fields of a block, however deep they lie. */
export const fieldsIn = (block: Block): readonly Field[] =>
  (blockKinds.get(block.kind)?.items?.(block) ?? []).flatMap((item) =>
    isField(item) ? [item] : fieldsIn(item),
  );

/** Fetches the heavy parts while nobody waits for them. Without a connection the page asks again. */
export function loadAhead(): void {
  for (const { load } of blockKinds.values()) void load?.().catch(() => undefined);
}
