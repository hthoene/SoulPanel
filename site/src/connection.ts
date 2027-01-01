import type {
  Done,
  Hit,
  LogEntry,
  News,
  Option,
  PageAnswer,
  Phase,
  Place,
  Pressed,
  Query,
  Rows,
  Saved,
  SaveStep,
  Start,
  Value,
  Values,
  Work,
} from './protocol.ts';
import type { Fields } from './wire/news.ts';

export type Why =
  /** There is no such page or object, or this person may not see it. */
  | 'not-found'
  /** The plugin has not answered in time, or is busy: it may answer later. */
  | 'late'
  /** Anything else: no connection, a plugin that is off. */
  | 'other';

/** A question the game server did not answer, with a sentence for the person. */
export class NoAnswer extends Error {
  readonly why: Why;
  /** What is wrong with single values, by their path. */
  readonly at: ReadonlyMap<string, string>;
  /** The whole refusal. Empty if nothing has come at all. */
  readonly said: Fields;

  constructor(
    text: string,
    why: Why = 'other',
    at: ReadonlyMap<string, string> = new Map(),
    said: Fields = {},
  ) {
    super(text);
    this.said = said;
    this.why = why;
    this.at = at;
  }
}

/**
 * The only way to the game server. Whoever implements it knows about rooms, keys and messages; the
 * rest of the site does not. Questions fail with `NoAnswer`.
 */
export interface Connection {
  readonly phase: Phase;
  /** Whether the game server hears just now. */
  readonly online: boolean;
  /** The session is over, and something was sent that no answer has come to. */
  readonly isUnanswered: boolean;
  /** What the game server can do besides the first set, such as `find-1`. */
  readonly can: ReadonlySet<string>;
  listen(hear: (news: News) => void): () => void;
  start(): Promise<Start>;
  log(): Promise<readonly LogEntry[]>;
  /** Also begins to listen for changes in it. */
  page(place: Place): Promise<PageAnswer>;
  /** Nobody looks at it any more. */
  leave(place: Place): void;
  list(place: Place, block: string, query: Query, signal: AbortSignal): Promise<Rows>;
  options(
    place: Place,
    path: string,
    text: string,
    signal: AbortSignal,
    /** What other fields of the page hold, if the choices depend on them. */
    others?: Fields,
  ): Promise<readonly Option[]>;
  /** Names the game server knows, such as those of its items. Needs `names-1`. */
  names(of: string, text: string, signal: AbortSignal): Promise<readonly Option[]>;
  /** Where the person stands in the game, or what they have selected there. Needs `here-1`. */
  here(what: 'position' | 'selection'): Promise<Value>;
  find(text: string, signal: AbortSignal): Promise<readonly Hit[]>;
  /** Asks for single values anew. Needs `read-1`, and `read-2` with others as they are typed. */
  read(place: Place, paths: readonly string[], others?: Fields): Promise<Values>;
  /** Presses a button of a plugin once. Needs `do-1`, as the two after it, and `do-2` for several objects. */
  press(
    place: Place,
    button: string,
    pressed: Pressed,
    tell: (step: SaveStep) => void,
  ): Promise<Done>;
  /** What goes on, or was finished a moment ago. */
  work(): Promise<readonly Work[]>;
  stop(id: string): Promise<void>;
  /**
   * Sends once what changes something: `save`, `propose`, `decide` or `undo`. Everything of one
   * plugin happens or nothing.
   */
  send(question: Fields, tell: (step: SaveStep) => void): Promise<Saved>;
  /** For pages that read the answer themselves, such as the log. */
  ask(question: Fields, signal?: AbortSignal): Promise<Fields>;
  end(): void;
  /** Ends the session, and removes everything this browser has kept. */
  forget(): Promise<void>;
  /** Unsaved changes, sealed so that nothing of them can be read without a session. */
  readonly kept: {
    read(): Promise<Fields | null>;
    /** `false` if this browser does not keep them. */
    write(content: Fields | null): Promise<boolean>;
  };
}
