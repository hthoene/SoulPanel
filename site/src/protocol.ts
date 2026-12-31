import type { Cbor } from './wire/cbor.ts';
import type { End, Fields } from './wire/news.ts';

/**
 * What the site works with once `read/` has made it from the messages of the game server: pages,
 * values with their versions, changes and answers. `docs/messages.md` describes the messages.
 */

/** Anything a field can hold. What is not set is `null`. */
export type Value = Cbor;

/** The order of objects in groups: the ids in each group. */
export type Arrangement = Readonly<Record<string, readonly string[]>>;

/** Names for ids that stand in a value, such as those of players. */
export type Names = ReadonlyMap<string, string>;

/** `unknown`: a word of a newer version. */
export type Counts = 'now' | 'reload' | 'restart' | 'unknown';

/** A few letters, as much as leaves room for another one beside it, or all there is. */
export type Size = 'short' | 'half' | 'full';

/** What a change needs besides the right to edit. A word this site does not know is `power`. */
export type Mark = 'normal' | 'careful' | 'private' | 'power' | 'locked';

/** The version of a value that is not there. */
export const NOT_THERE = 'none';
/** Instead of a version nobody has told, such as that of a cell that only shows something. */
export const UNKNOWN = '';

/** A value as its owner has it now. */
export type Stamped = {
  /** What counts, or will count after the restart or reload it waits for. */
  readonly value: Value;
  /** Made from the content; only the owner understands it. */
  readonly version: string;
  /** What is in force until then. */
  readonly until?: Value;
  /** What it waits for, if that is not what its field says: a file edited by hand waits for a reload. */
  readonly counts?: Counts;
  /**
   * For a secret, whose value is never sent: whether one is in force. `value` and `until` are `true`
   * where there is one.
   */
  readonly isSet?: boolean;
  /** Of a secret: a change waits, and nobody has said whether there will be one. `value` is `true`. */
  readonly isUnclear?: boolean;
  /** What counts while there is no value of its own, such as that of a group above. */
  readonly above?: Value;
  readonly names?: Names;
  /** Who changed it last, if that is known. */
  readonly by?: { readonly name: string; readonly how: string; readonly at?: number };
  /** What the owner says about it, such as "in force, but the disk is full". */
  readonly state?: string;
};

export type Values = ReadonlyMap<string, Stamped>;

export type Option = {
  readonly value: string;
  readonly label: string;
  readonly help?: string;
  /** Of a block: what else can be chosen about it. */
  readonly properties?: Readonly<Record<string, readonly string[]>>;
};

/** A comparison with other fields of the page. */
export type Condition =
  | { readonly field: string; readonly is: readonly Value[] }
  | { readonly all: readonly Condition[] }
  | { readonly any: readonly Condition[] }
  | { readonly not: Condition };

type Common = {
  /** A word of the register, or `unknown`. */
  readonly kind: string;
  readonly title: string;
  readonly help?: string;
  readonly when?: Condition;
  /** As the owner has sent it, with everything this site does not know. */
  readonly raw: Fields;
};

/** A part of a page that holds one value. What its kind knows besides stands in `src/fields/`. */
export type Field = Common & {
  readonly path: string;
  readonly mark: Mark;
  readonly counts: Counts;
  readonly default?: Value;
  /** The value that means "none", and its word. */
  readonly none?: Value;
  readonly noneTitle?: string;
  /** The right somebody lacks to change it. */
  readonly missing?: string;
  /** A change is only proposed, and somebody else decides about it. */
  readonly proposes: boolean;
  /** Whether it may be missing. */
  readonly optional: boolean;
  /** How much room it needs, if its owner says so. */
  readonly size?: Size;
  /** Paths it had in older versions of the plugin. */
  readonly was: readonly string[];
};

/** Any other part of a page. What its kind knows besides stands in `src/blocks/`. */
export type Block = Common & { readonly id: string };

export type Item = Field | Block;

export const isField = (item: Item): item is Field => 'path' in item;

export type Noun = { readonly one: string; readonly many: string };

export type Row = {
  readonly id: string;
  readonly title: string;
  readonly help?: string;
  /** A colour of the game's map, as `#rrggbb`. */
  readonly colour?: string;
  /** Of the whole object, for its removal. */
  readonly version?: string;
  readonly cells: Values;
};

export type Page = {
  readonly items: readonly Item[];
  readonly aside: readonly Item[];
  /** How one object of this page looks. */
  readonly object?: {
    readonly items: readonly Item[];
    readonly aside: readonly Item[];
    /** What it means to delete one. */
    readonly removal?: string;
  };
  /** What the name of a new object is called and may be. `options`: only names of that path. */
  readonly making: { readonly title?: string; readonly help?: string; readonly options?: string };
  /** Fields that are no more, with the reason. */
  readonly gone: ReadonlyMap<string, string>;
};

export type Verb = 'change' | 'make' | 'remove';

export type PageInfo = {
  readonly id: string;
  readonly title: string;
  readonly count?: number;
};

export type PluginInfo = {
  readonly id: string;
  readonly title: string;
  readonly version: string;
  readonly help?: string;
  /** Why it has no pages, such as "does not answer yet". */
  readonly state?: string;
  readonly pages: readonly PageInfo[];
  /** What the person may do with all of its settings as a file. */
  readonly settings: ReadonlySet<string>;
};

/** The short list: everything the frame needs, and nothing about single pages. */
export type Start = {
  readonly server: string;
  readonly person: string;
  readonly role: string;
  /** Beside pages, such as `log` or `undo`. */
  readonly may: ReadonlySet<string>;
  readonly plugins: readonly PluginInfo[];
  /** Settings that wait for a restart. */
  readonly waiting: readonly {
    readonly text: string;
    readonly place: Place;
    readonly path: string;
  }[];
  /** Bytes of one file and of a piece at most. Without it no files go in or out. */
  readonly files?: { readonly most: number; readonly piece: number };
};

export type LogEntry = {
  readonly id: string;
  /** Seconds since 1970. */
  readonly at: number;
  readonly person?: string;
  readonly text: string;
  readonly detail?: string;
};

/** Where values are: a page, or one object of it. */
export type Place = { readonly plugin: string; readonly page: string; readonly object?: string };

export type PageAnswer = {
  readonly page: Page;
  /** The name of the page, or of the object on the page of one. */
  readonly head: { readonly title?: string; readonly help?: string };
  /** Of the whole object, for its removal. */
  readonly version?: string;
  readonly values: Values;
  /** Also what is only proposed. */
  readonly can: ReadonlySet<Verb>;
  readonly proposes: ReadonlySet<Verb>;
  /** The first rows of tables, by the id of their block. */
  readonly rows: ReadonlyMap<string, Rows>;
};

export type Sort = { readonly path: string; readonly down: boolean };

export type Query = {
  readonly search: string;
  readonly where: Readonly<Record<string, Value>>;
  /** By the first one, what is equal there by the next one. Empty: as the owner lists them. */
  readonly sort: readonly Sort[];
  /** Counted from 1. */
  readonly page: number;
  readonly size: number;
};

export type Rows = {
  readonly rows: readonly Row[];
  /** How many fit, if the owner knows it. */
  readonly total?: number;
  /** How many there are without search and filters. */
  readonly all?: number;
  /** Whether more follow. */
  readonly more: boolean;
};

export type Hit = {
  readonly place: Place;
  readonly path?: string;
  readonly title: string;
  readonly help?: string;
  readonly group: string;
};

export type SaveStep =
  | { readonly step: 'checking' }
  /** A question waits in the game. */
  | { readonly step: 'asked' }
  | { readonly step: 'saving' }
  | { readonly step: 'in-force'; readonly plugin: string }
  /** The connection broke; whether the save arrived is not known yet. */
  | { readonly step: 'looking' };

/** What became of one of several objects a button was pressed for. */
export type Fate = {
  readonly object: string;
  /** Why it was not done to this one: a word, such as `conflict`. */
  readonly refused?: string;
  readonly text?: string;
  /** Of the whole object as it is now. */
  readonly version?: string;
};

/** What a plugin answered to a button. */
export type Done =
  | {
      readonly kind: 'done';
      readonly text?: string;
      /** For fields of the page, as proposals that nobody has saved. */
      readonly values: Fields;
      readonly link?: Place & { readonly path?: string };
      readonly items: readonly Item[];
      /** With several objects, of each of them. */
      readonly each: readonly Fate[];
    }
  /**
   * It goes on. How far it is stands in the list of work. `each`: those of several objects it is not
   * done to.
   */
  | { readonly kind: 'work'; readonly id: string; readonly each: readonly Fate[] }
  /** Nothing has happened: the person should agree first. */
  | { readonly kind: 'ask'; readonly text: string };

/** Something that takes longer than an answer. */
export type Work = {
  readonly id: string;
  readonly plugin: string;
  readonly title: string;
  readonly place?: Place;
  readonly by?: string;
  /** Seconds since 1970. */
  readonly since?: number;
  /** From 0 to 1, if that is known. */
  readonly share?: number;
  readonly text?: string;
  /** Only if the plugin says so; anything else goes on to its end. */
  readonly canStop: boolean;
  /** `other`: it is over, and a part may have happened. */
  readonly end?: 'done' | 'unsaved' | 'refused' | 'other';
  /** Once it is over: what the plugin says, and of each of several objects. */
  readonly said?: string;
  readonly each: readonly Fate[];
};

/** What is asked with a button: what was typed into its fields, and which step was finished. */
export type Pressed = {
  readonly values?: Fields;
  readonly step?: string;
  /** The person has agreed to what the plugin asked. */
  readonly agreed?: boolean;
  /** The file whose preview the person has seen. */
  readonly file?: string;
  /** Those it is pressed for, as they were seen. Needs `do-2`. */
  readonly objects?: readonly { readonly object: string; readonly version: string }[];
};

export type SaveResult = {
  readonly plugin: string;
  /**
   * `in-force`: it works, but the owner could not write it to the disk yet. `unknown`: the plugin
   * was stopped in the middle.
   */
  readonly result: 'saved' | 'in-force' | 'refused' | 'conflict' | 'unknown';
  readonly text?: string;
  /** New objects that got another name than was asked for. */
  readonly made: ReadonlyMap<number, string>;
  /** What belongs to single changes: which one, a path in it, a reason, the present value. */
  readonly at: readonly {
    readonly change: number;
    readonly path?: string;
    readonly text?: string;
    readonly now?: Stamped;
  }[];
};

/** What became of changes. */
export type Saved = {
  readonly results: readonly SaveResult[];
  /** They wait for somebody else, who decides about them. */
  readonly isProposed: boolean;
};

export type Phase =
  /** The page was opened without a link, or with a damaged one. */
  | { readonly phase: 'no-link'; readonly damaged: boolean }
  /** Nothing was heard yet. `again`: the service or the server is not reachable just now. */
  | { readonly phase: 'connecting'; readonly again: boolean }
  /** The code is shown and waits for its command in the game. */
  | { readonly phase: 'code'; readonly code: string }
  | { readonly phase: 'open' }
  /** `unconfirmed`: it was ended here, and the server has not said so. */
  | { readonly phase: 'ended'; readonly reason: End | 'version' | 'unconfirmed' };

export type News =
  | { readonly kind: 'phase'; readonly phase: Phase }
  | { readonly kind: 'online'; readonly online: boolean }
  | {
      readonly kind: 'changed';
      readonly place: Place;
      readonly values: Values;
      /** Of the whole object. */
      readonly version?: string;
    }
  /** Rows of a table are different, or, with `order`, which ones there are. */
  | {
      readonly kind: 'rows';
      readonly place: Place;
      readonly rows: readonly Row[];
      readonly order: boolean;
    }
  | { readonly kind: 'gone'; readonly place: Place }
  /** Something about people is different, which the page that shows it asks for again. */
  | { readonly kind: 'people'; readonly of: 'sessions' | 'guests' | 'proposals' }
  /** Rights or plugins are different now. */
  | { readonly kind: 'pages' };
