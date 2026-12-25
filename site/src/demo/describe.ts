import type { Cbor } from '../wire/cbor.ts';
import type { Fields } from '../wire/news.ts';
import { given } from '../read/parts.ts';

/** How the made-up pages are written down. `field` makes what a plugin would send. */

export type Choice = { readonly value: string; readonly label: string; readonly help?: string };

export type Sketch = {
  readonly path: string;
  readonly title: string;
  readonly help?: string;
  readonly mark?: 'power';
  readonly counts?: 'restart';
  readonly default?: Cbor;
} & (
  | { readonly kind: 'switch' | 'three-way' | 'people' | 'secret' | 'id' }
  | {
      readonly kind: 'number';
      readonly from: number;
      readonly to: number;
      readonly decimals?: number;
      readonly unit?: string;
      readonly none?: number;
      readonly noneTitle?: string;
    }
  | { readonly kind: 'text' | 'long-text'; readonly most: number }
  | { readonly kind: 'choice' | 'choices'; readonly options: readonly Choice[] }
  /** The choices are asked for. */
  | { readonly kind: 'choice'; readonly ask: true; readonly noneTitle: string }
);

const words = (options: readonly Choice[]): Cbor =>
  options.map(({ value, label, help }) =>
    value === label && !help ? value : given({ word: value, title: label, help }),
  );

function shapeOf(sketch: Sketch): Fields {
  switch (sketch.kind) {
    case 'switch':
      return { is: 'yes-no' };
    case 'three-way':
      return { is: 'word', words: ['allow', 'deny'] };
    case 'number': {
      const { from, to, decimals } = sketch;
      return decimals ? { is: 'decimal', from, to, decimals } : { is: 'whole', from, to };
    }
    case 'text':
    case 'long-text':
      return { is: 'text', most: sketch.most };
    case 'secret':
      return { is: 'text', least: 8, most: 256 };
    case 'id':
      return { is: 'id', registry: 'item' };
    case 'people':
      return { is: 'list', of: { is: 'player', groups: true } };
    case 'choice':
      return 'ask' in sketch
        ? { is: 'word', words: [] }
        : { is: 'word', words: words(sketch.options) };
    case 'choices':
      return { is: 'list', of: { is: 'word', words: words(sketch.options) } };
  }
}

export function field(sketch: Sketch, missing?: string): Fields {
  const { kind, path, title, help, mark = 'normal', counts } = sketch;
  return given({
    kind: kind === 'id' ? 'text' : kind,
    path,
    title,
    help,
    mark,
    counts,
    default: sketch.default,
    shape: shapeOf(sketch),
    missing,
    unit: 'unit' in sketch ? sketch.unit : undefined,
    none: 'none' in sketch ? sketch.none : undefined,
    'none-title': 'noneTitle' in sketch ? sketch.noneTitle : undefined,
    ask: 'ask' in sketch ? true : undefined,
    secret: kind === 'secret' ? true : undefined,
  });
}

export type Section = {
  readonly id: string;
  readonly title: string;
  readonly help?: string;
  readonly fields: readonly Sketch[];
};

export const section = ({ id, title, help, fields }: Section, missing?: string): Fields =>
  given({
    kind: 'section',
    id,
    title,
    help,
    blocks: fields.map((one) => field(one, missing)),
  });

export type Settings = {
  readonly title: string;
  readonly help: string;
  readonly sections: readonly Section[];
};

export const settingsPage = ({ title, help, sections }: Settings, missing?: string): Fields => ({
  title,
  help,
  blocks: sections.map((one) => section(one, missing)),
});
