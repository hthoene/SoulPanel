import { type ComponentType, createElement, lazy, useState } from 'react';
import { dress, fetched } from '../fetched.ts';
import type { Where } from '../fields/use-field.ts';
import type { Block, Item, Verb } from '../protocol.ts';
import type { ReadItems } from '../read/page.ts';
import type { Fields } from '../wire/news.ts';

export type BlockProps<B extends Block = Block> = Where & {
  readonly block: B;
  readonly can: ReadonlySet<Verb>;
};

/** Everything the site knows about one kind of block, with one line in `register.ts`. */
export type BlockKind<B extends Block = Block> = {
  /** Reads what belongs to this kind. `null`: it cannot be drawn like that. */
  readonly read: (raw: Fields, base: Block, read: ReadItems) => B | null;
  /** The fields and blocks in it, so that others find them. */
  readonly items?: (block: B) => readonly Item[];
  readonly Draw: ComponentType<BlockProps<B>>;
  /** Fetches what `heavy` left out of the first load. */
  readonly load?: () => Promise<unknown>;
};

/** For a kind whose component lies in a file of its own, because the start page does without it. */
export function heavy<B extends Block>(
  fetch: () => Promise<{ default: ComponentType<BlockProps<B>> }>,
): Pick<BlockKind<B>, 'Draw' | 'load'> {
  let ready: ComponentType<BlockProps<B>> | undefined;
  const load = async () => {
    const [file] = await Promise.all([fetch(), dress('more')]);
    ready = file.default;
    return file;
  };
  const Late = lazy(() => fetched(load));
  // A `lazy` component waits once even if its file is here, and React then shows it 300 ms later.
  const Draw = (props: BlockProps<B>) => {
    const [View] = useState<ComponentType<BlockProps<B>>>(() => ready ?? Late);
    return createElement(View, props);
  };
  return { Draw, load };
}

/** Forgets the type of its blocks: `read` makes them and nobody else gives it others. */
export const blockKind = <B extends Block>(kind: BlockKind<B>): BlockKind =>
  kind as unknown as BlockKind;
