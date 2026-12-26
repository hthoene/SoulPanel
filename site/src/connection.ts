import type {
  Hit,
  LogEntry,
  News,
  Option,
  PageAnswer,
  Phase,
  Place,
  Query,
  Rows,
  SaveResult,
  SaveStep,
  Start,
  Value,
} from './protocol.ts';
import type { Fields } from './wire/news.ts';

export type Why =
  /** There is no such page or object, or this person may not see it. */
  | 'not-found'
  /** Anything else: no connection, no answer in time, a plugin that is off. */
  | 'other';

/** A question the game server did not answer, with a sentence for the person. */
export class NoAnswer extends Error {
  readonly why: Why;

  constructor(text: string, why: Why = 'other') {
    super(text);
    this.why = why;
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
  /** Sends the changes once. Everything of one plugin happens or nothing. */
  save(changes: readonly Fields[], tell: (step: SaveStep) => void): Promise<readonly SaveResult[]>;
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
