import { type ComponentType, createElement, Suspense, use } from 'react';
import { Skeleton } from '@slop2gether/react/skeleton';
import { dress, fetched } from '../fetched.ts';
import { separate, type Separate, useSeparate } from '../separate.ts';
import type { Field, Names, Place, Stamped, Value } from '../protocol.ts';
import type { Fields } from '../wire/news.ts';

export type ControlProps<F extends Field = Field> = {
  readonly field: F;
  readonly place: Place;
  readonly value: Value;
  /** What the server has. */
  readonly now: Stamped | undefined;
  readonly names: Names;
  /** `names` belong to ids that are new in the value. */
  readonly set: (value: Value, names?: Names) => void;
  readonly id: string;
  /** The row sets both. */
  readonly 'aria-describedby'?: string | undefined;
  readonly 'aria-invalid'?: boolean | undefined;
};

/**
 * Everything the site knows about one kind of field. It stands in one file, with one line in
 * `register.ts`; nothing else asks for a kind by its name.
 */
export type FieldKind<F extends Field = Field> = {
  /** Reads what belongs to this kind. `null`: it does not know this shape of values. */
  readonly read: (raw: Fields, base: Field) => F | null;
  /** The value in words. `null` and the value for "none" are named before. */
  readonly show: (field: F, value: Value, names: Names) => string;
  /** What is wrong with a value, as far as the description says. The owner checks it again. */
  readonly mistake?: (field: F, value: Value) => string | undefined;
  /** Joins a change with a new present value, where both can hold. Without it that is a conflict. */
  readonly join?: (was: Value, mine: Value, now: Value) => Value;
  /** For values that are changed by single entries, and not sent as a whole. */
  readonly parts?: (
    was: Value,
    mine: Value,
  ) => { readonly add: readonly Value[]; readonly take: readonly Value[] };
  /** Is never kept in the browser. */
  readonly secret?: boolean;
  /** Needs the whole width, below the text. */
  readonly wide?: boolean | ((field: F) => boolean);
  /** The fields a value of this kind is made of. */
  readonly inner?: (field: F) => readonly Field[];
  /** What a new one begins with, where a value is made of others. Without it there is none yet. */
  readonly start?: (field: F) => Value;
  /** Missing where the block that owns the field draws it. */
  readonly Control?: ComponentType<ControlProps<F>>;
};

/** The files of the controls that have one. */
const files = new WeakMap<object, Separate<unknown>>();

export const fileOf = (kind: FieldKind | undefined): Separate<unknown> | undefined =>
  kind?.Control && files.get(kind.Control);

/**
 * A control in a file of its own, because most pages do without it. A page that has such a field is
 * drawn when it is here, since nobody knows before how much room it takes.
 */
export function late<F extends Field>(
  fetch: () => Promise<{ default: ComponentType<ControlProps<F>> }>,
): ComponentType<ControlProps<F>> {
  const file = separate(async () => {
    const [{ default: Control }] = await Promise.all([fetch(), dress('more')]);
    return Control;
  });
  const Late = (props: ControlProps<F>) => {
    const Control = useSeparate(file);
    const empty = createElement(Skeleton);
    return createElement(
      Suspense,
      { fallback: empty },
      Control ? createElement(Control, props) : empty,
    );
  };
  files.set(Late, file);
  return Late;
}

type Controls = typeof import('./controls.ts');

let controls: Controls | undefined;
let coming: Promise<Controls> | undefined;

/** The controls most pages need. The first page is drawn as soon as they are here. */
export const loadControls = (): Promise<Controls> =>
  (coming ??= fetched(() => import('./controls.ts')).then((all) => (controls = all)));

/** A control from `controls.ts`. */
export function early<F extends Field>(
  pick: (all: Controls) => ComponentType<ControlProps<F>>,
): ComponentType<ControlProps<F>> {
  return (props) => createElement(pick(controls ?? use(loadControls())), props);
}

/** Forgets the type of its fields: `read` makes them and nobody else gives it others. */
export const fieldKind = <F extends Field>(kind: FieldKind<F>): FieldKind =>
  kind as unknown as FieldKind;

export const attributes = (
  props: Pick<ControlProps, 'id' | 'aria-describedby' | 'aria-invalid'>,
) => ({
  id: props.id,
  'aria-describedby': props['aria-describedby'],
  'aria-invalid': props['aria-invalid'],
});
