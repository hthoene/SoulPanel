/**
 * What the site and the game server say to each other: descriptions of pages, values with their
 * versions, changes and answers. The names follow section 4 of the architecture.
 */

/** Anything a field can hold. What is not set is `null`. */
export type Value =
  null | boolean | number | string | readonly Value[] | { readonly [name: string]: Value };

/** The order of objects in groups: the ids in each group. */
export type Arrangement = Readonly<Record<string, readonly string[]>>;

export type Counts = 'now' | 'reload' | 'restart';

/** A value as its owner has it now. */
export type Stamped = {
  /** What is live. Missing for a secret. */
  readonly value: Value;
  /** Made from the content; only the owner understands it. */
  readonly version: string;
  /** What the file has, if it only counts later. */
  readonly stored?: Value;
  /** Who changed it last, if that is known. */
  readonly by?: { readonly name: string; readonly how: string; readonly time: string };
};

export type Values = Readonly<Record<string, Stamped>>;

export type Option = {
  readonly value: string;
  readonly label: string;
  readonly help?: string;
};

/** What a change needs besides the right to edit. */
export type Mark = 'normal' | 'careful' | 'power';

type FieldBase = {
  readonly path: string;
  readonly title: string;
  readonly help?: string;
  readonly mark?: Mark;
  readonly counts?: Counts;
  readonly default?: Value;
  /** The right somebody lacks to change it. */
  readonly missing?: string;
};

export type Field = FieldBase &
  (
    | { readonly kind: 'switch' }
    | { readonly kind: 'three-way' }
    | {
        readonly kind: 'number';
        readonly from?: number;
        readonly to?: number;
        readonly step?: number;
        readonly decimals?: number;
        readonly unit?: string;
        /** A value that means something of its own, such as 0 for "no limit". */
        readonly special?: { readonly value: number; readonly label: string };
      }
    | {
        readonly kind: 'text';
        readonly most?: number;
        readonly long?: boolean;
        readonly pattern?: { readonly source: string; readonly words: string };
      }
    | { readonly kind: 'choice'; readonly options: readonly Option[]; readonly none?: string }
    | { readonly kind: 'choices'; readonly options: readonly Option[] }
    | { readonly kind: 'people' }
    | { readonly kind: 'secret' }
    /** Not drawn as a field: order, new and removed objects are changes like all others. */
    | { readonly kind: 'order'; readonly groups: readonly Option[] }
    | { readonly kind: 'make' }
    | { readonly kind: 'remove' }
  );

export type Shape = {
  readonly id: string;
  readonly title: string;
  readonly from: readonly [x: number, z: number];
  readonly to: readonly [x: number, z: number];
};

export type Block =
  | {
      readonly kind: 'section';
      readonly id: string;
      readonly title: string;
      readonly help?: string;
      readonly fields: readonly Field[];
    }
  | {
      /** Many fields of which few are set. */
      readonly kind: 'flags';
      readonly id: string;
      readonly title: string;
      readonly fields: readonly Field[];
    }
  | {
      readonly kind: 'map';
      readonly id: string;
      readonly title: string;
      readonly shapes: readonly Shape[];
      readonly facts: readonly { readonly title: string; readonly text: string }[];
    }
  | {
      readonly kind: 'table';
      readonly id: string;
      readonly noun: Noun;
      readonly columns: readonly Column[];
      readonly filters: readonly { readonly path: string; readonly field: Field }[];
    }
  | {
      /** Objects in groups with an order of their own, edited in the row. */
      readonly kind: 'ordered-table';
      readonly id: string;
      readonly noun: Noun;
      readonly order: Field & { readonly kind: 'order' };
      readonly groups: readonly Option[];
      readonly groupTitle: string;
      readonly fields: readonly (Field & { readonly kind: 'number' })[];
      readonly known: readonly Option[];
      readonly rows: readonly Row[];
    };

export type Noun = { readonly one: string; readonly many: string };

export type Column = {
  readonly path: string;
  readonly title: string;
  readonly numeric?: boolean;
  readonly sort?: boolean;
  /** Stays on a narrow screen. */
  readonly phone?: boolean;
};

export type Row = {
  readonly id: string;
  readonly title: string;
  readonly help?: string;
  /** A colour of the game's map, as `#rrggbb`. */
  readonly colour?: string;
  readonly cells?: Readonly<Record<string, string | number>>;
  readonly values?: Values;
};

export type PageDescription = {
  readonly title: string;
  readonly help?: string;
  readonly blocks: readonly Block[];
  readonly aside?: readonly Block[];
};

export type Verb = 'edit' | 'make' | 'remove';

export type PageInfo = {
  readonly id: string;
  readonly title: string;
  readonly count?: number;
};

export type PluginInfo = {
  readonly id: string;
  readonly title: string;
  readonly version: string;
  readonly help: string;
  readonly pages: readonly PageInfo[];
};

/** The short list: everything the frame needs, and nothing about single pages. */
export type Start = {
  readonly server: string;
  readonly person: string;
  readonly role: string;
  readonly plugins: readonly PluginInfo[];
  readonly waiting: readonly {
    readonly text: string;
    readonly place: Place;
    readonly path: string;
  }[];
  readonly log: readonly {
    readonly id: string;
    readonly time: string;
    readonly text: string;
    readonly detail: string;
  }[];
};

/** Where values are: a page, or one object of it. */
export type Place = { readonly plugin: string; readonly page: string; readonly object?: string };

export type PageAnswer = {
  readonly description: PageDescription;
  readonly values: Values;
  readonly can: readonly Verb[];
};

export type Query = {
  readonly search: string;
  readonly where: Readonly<Record<string, string>>;
  readonly sort: string;
  readonly descending: boolean;
  /** Counted from 1. */
  readonly page: number;
  readonly size: number;
};

export type Rows = { readonly rows: readonly Row[]; readonly total: number; readonly all: number };

export type Hit = {
  readonly place: Place;
  readonly path?: string;
  readonly title: string;
  readonly help?: string;
  readonly group: string;
};

/** One change of a save, with the version it is based on. */
export type Change = {
  readonly key: string;
  readonly place: Place;
  readonly path: string;
  readonly version: string;
  readonly was: Value;
  readonly value: Value;
};

export type SaveStep =
  | { readonly step: 'checking' }
  /** A question waits in the game. */
  | { readonly step: 'asked' }
  | { readonly step: 'saving' }
  | { readonly step: 'in-force'; readonly plugin: string }
  /** The connection broke; whether the save arrived is not known yet. */
  | { readonly step: 'looking' };

export type SaveResult = {
  readonly plugin: string;
  /** `in-force`: it works, but the owner could not write it to the disk yet. */
  readonly result: 'saved' | 'in-force' | 'refused' | 'conflict';
  readonly text?: string;
  /** Reasons for single changes, by their key. */
  readonly at?: Readonly<Record<string, string>>;
};

export type Phase =
  /** The code is shown and waits for its command in the game. */
  | { readonly phase: 'code'; readonly code: string }
  | { readonly phase: 'open' }
  | { readonly phase: 'link-over'; readonly reason: 'expired' | 'refused' }
  | { readonly phase: 'ended'; readonly reason: 'here' | 'game' | 'idle' };

export type News =
  | { readonly kind: 'phase'; readonly phase: Phase }
  | { readonly kind: 'online'; readonly online: boolean }
  | { readonly kind: 'changed'; readonly place: Place; readonly values: Values }
  | { readonly kind: 'gone'; readonly place: Place }
  /** Rights or plugins are different now. */
  | { readonly kind: 'pages' };
