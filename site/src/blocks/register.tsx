import { Card } from '@slop2gether/react/card';
import { Skeleton } from '@slop2gether/react/skeleton';
import { type ComponentType, lazy, Suspense } from 'react';
import type { Where } from '../fields/use-field.ts';
import type { Block, Verb } from '../protocol.ts';
import { Flags } from './flags.tsx';
import { Section } from './section.tsx';

type Kind = Block['kind'];

export type BlockProps<K extends Kind = Kind> = Where & {
  readonly block: Block & { readonly kind: K };
  readonly can: readonly Verb[];
};

/** All kinds of blocks. A new one is a file and a line here; what is heavy loads when needed. */
const blocks: { readonly [K in Kind]: ComponentType<BlockProps<K>> } = {
  section: Section,
  flags: Flags,
  map: lazy(() => import('./map.tsx')),
  table: lazy(() => import('./table.tsx')),
  'ordered-table': lazy(() => import('./ordered-table.tsx')),
};

export function BlockView(props: BlockProps) {
  // The register pairs each kind with its component, which the type of `props` cannot say.
  const Draw = blocks[props.block.kind] as ComponentType<BlockProps> | undefined;
  if (!Draw) {
    return (
      <Card heading="Not shown here">
        <p>This part of the page needs a newer SoulPanel site. Nothing in it is changed.</p>
      </Card>
    );
  }
  return (
    <Suspense fallback={<Skeleton variant="image" />}>
      <Draw {...props} />
    </Suspense>
  );
}
