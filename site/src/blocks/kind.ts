import { type ComponentType, createElement, lazy } from 'react';
import { dress, fetched } from '../fetched.ts';
import { separate, useSeparate } from '../separate.ts';
import { Shape } from './shape.tsx';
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
  /** Takes the place of the page while somebody is in the middle of it, such as steps. */
  readonly Full?: ComponentType<BlockProps<B>>;
  /** Too large for the card of a section: it stands below. */
  readonly apart?: true;
  /** Fetches what `heavy` left out of the first load. */
  readonly load?: () => Promise<unknown>;
};

type Views = typeof import('./views.ts');

let all: Views | undefined;

/** The blocks most pages have. The first page is drawn as soon as they are here. */
export const views = async (): Promise<Views> => {
  if (all) return all;
  const [file] = await Promise.all([import('./views.ts'), dress('more')]);
  return (all = file);
};

/** For a small component, which `views.ts` brings together with others. */
export function light<B extends Block>(
  pick: (all: Views) => ComponentType<BlockProps<B>>,
): Pick<BlockKind<B>, 'Draw' | 'load'> {
  const Late = lazy(() => fetched(async () => ({ default: pick(await views()) })));
  return { Draw: (props) => createElement(all ? pick(all) : Late, props) };
}

/** For one that only shows something and reads that itself. */
export const shows = (pick: (all: Views) => ComponentType<BlockProps>): BlockKind => ({
  read: (_, base) => base,
  ...light(pick),
});

/** The same for one that is large. */
export const heavyShow = (
  fetch: () => Promise<{ default: ComponentType<BlockProps> }>,
): BlockKind => ({ read: (_, base) => base, ...heavy(fetch) });

/** For a kind whose component lies in a file of its own, because the start page does without it. */
export function heavy<B extends Block>(
  fetch: () => Promise<{ default: ComponentType<BlockProps<B>> }>,
): Pick<BlockKind<B>, 'Draw' | 'load'> {
  const file = separate(async () => {
    const [{ default: View }] = await Promise.all([fetch(), dress('more')]);
    return View;
  });
  const Draw = (props: BlockProps<B>) => {
    const View = useSeparate(file);
    return View ? createElement(View, props) : createElement(Shape);
  };
  return { Draw, load: file.load };
}

/** Forgets the type of its blocks: `read` makes them and nobody else gives it others. */
export const blockKind = <B extends Block>(kind: BlockKind<B>): BlockKind =>
  kind as unknown as BlockKind;
