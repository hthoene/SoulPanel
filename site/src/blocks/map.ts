import type { Block, Value } from '../protocol.ts';
import { list, maps, text } from '../read/parts.ts';
import type { Fields } from '../wire/news.ts';
import { record } from '../values.ts';
import { blockKind, heavy } from './kind.ts';

export type Shape = {
  readonly id: string;
  readonly title: string;
  readonly from: readonly [x: number, z: number];
  readonly to: readonly [x: number, z: number];
};

/** `content` is the path of the value with what is on the map. */
export type MapBlock = Block & { readonly content: string };

export type MapContent = {
  readonly shapes: readonly Shape[];
  readonly facts: readonly { readonly title: string; readonly text: string }[];
};

/** Far beyond every world. What is farther away cannot be drawn. */
const FARTHEST = 1e9;

const isBlock = (value: Value | undefined): value is number =>
  typeof value === 'number' && Math.abs(value) <= FARTHEST;

function corner(from: Fields, name: string): readonly [number, number] | null {
  const [x, z] = list(from, name);
  return isBlock(x) && isBlock(z) ? [x, z] : null;
}

export function readContent(value: Value | undefined): MapContent {
  const content = record(value);
  return {
    shapes: maps(content, 'shapes').flatMap((shape) => {
      const [id, from, to] = [text(shape, 'id'), corner(shape, 'from'), corner(shape, 'to')];
      return id !== undefined && from && to
        ? [
            {
              id,
              from: [Math.min(from[0], to[0]), Math.min(from[1], to[1])],
              to: [Math.max(from[0], to[0]), Math.max(from[1], to[1])],
              title: text(shape, 'title') ?? id,
            },
          ]
        : [];
    }),
    facts: maps(content, 'facts').map((fact) => ({
      title: text(fact, 'title') ?? '',
      text: text(fact, 'text') ?? '',
    })),
  };
}

/** Areas of a world. The object of the page is in the middle. */
export const map = blockKind<MapBlock>({
  read: (raw, base) => {
    const content = text(raw, 'content');
    return content === undefined ? null : { ...base, content };
  },
  apart: true,
  ...heavy(() => import('./map-view.tsx')),
});
