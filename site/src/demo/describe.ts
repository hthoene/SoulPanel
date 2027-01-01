import type { Cbor } from '../wire/cbor.ts';
import type { Size } from '../protocol.ts';
import type { Fields } from '../wire/news.ts';
import { given } from '../read/parts.ts';

/** How the made-up pages are written down. `field` makes what a plugin would send. */

export type Choice = { readonly value: string; readonly label: string; readonly help?: string };

export type Sketch = {
  readonly path: string;
  readonly title: string;
  readonly help?: string;
  readonly mark?: 'power' | 'locked';
  readonly size?: Size;
  /** The values it is worked out of. */
  readonly with?: readonly string[];
  readonly counts?: 'restart';
  readonly default?: Cbor;
} & (
  | {
      readonly kind:
        | 'switch'
        | 'three-way'
        | 'people'
        | 'limits'
        | 'texts'
        | 'secret'
        | 'secret-table'
        | 'id'
        | 'area';
    }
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

export const words = (options: readonly Choice[]): readonly Fields[] =>
  options.map(({ value, label, help }) =>
    given({ value, title: value === label ? undefined : label, help }),
  );

function shapeOf(sketch: Sketch): Fields {
  switch (sketch.kind) {
    case 'switch':
      return { kind: 'yes-no' };
    case 'three-way':
      return { kind: 'word', words: [{ value: 'allow' }, { value: 'deny' }] };
    case 'number': {
      const { from, to, decimals } = sketch;
      return decimals ? { kind: 'decimal', from, to, decimals } : { kind: 'whole', from, to };
    }
    case 'text':
    case 'long-text':
      return { kind: 'text', most: sketch.most };
    case 'secret':
      return { kind: 'text', least: 8, most: 256 };
    case 'secret-table':
      return { kind: 'map', most: 1000, of: { kind: 'text', least: 1 } };
    case 'limits':
      return { kind: 'map', most: 20, of: { kind: 'whole', from: 0, to: 100 } };
    case 'texts':
      return { kind: 'list', most: 10, of: { kind: 'text', least: 1, most: 32 } };
    case 'id':
      return { kind: 'id', registry: 'item' };
    case 'area':
      return { kind: 'area' };
    case 'people':
      return { kind: 'list', of: { kind: 'player', groups: true } };
    case 'choice':
      return 'ask' in sketch ? { kind: 'text' } : { kind: 'word', words: words(sketch.options) };
    case 'choices':
      return { kind: 'list', of: { kind: 'word', words: words(sketch.options) } };
  }
}

/** Its value is never sent. */
export const isSecret = ({ kind }: Sketch): boolean => kind === 'secret' || kind === 'secret-table';

export function field(sketch: Sketch, missing?: string): Fields {
  const { kind, path, title, help, mark = 'normal', counts } = sketch;
  return given({
    kind: kind === 'three-way' || kind === 'long-text' ? kind : 'field',
    id: path,
    path,
    title,
    help,
    mark,
    counts,
    default: sketch.default,
    shape: shapeOf(sketch),
    missing,
    size: sketch.size,
    with: sketch.with,
    unit: 'unit' in sketch ? sketch.unit : undefined,
    none: 'none' in sketch ? sketch.none : undefined,
    'none-title': 'noneTitle' in sketch ? sketch.noneTitle : undefined,
    // What has no default may be missing.
    optional:
      sketch.default === undefined && !sketch.with && kind !== 'secret-table' ? true : undefined,
    options: 'ask' in sketch || kind === 'people' ? true : undefined,
    secret: isSecret(sketch) || undefined,
  });
}

/** A page: its name, and what a plugin says it is made of. */
export type Described = {
  readonly title: string;
  readonly help: string;
  readonly description: Fields;
};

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

export const settingsPage = ({ title, help, sections }: Settings, missing?: string): Described => ({
  title,
  help,
  description: { blocks: sections.map((one) => section(one, missing)) },
});
