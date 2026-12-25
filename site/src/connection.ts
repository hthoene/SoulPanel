import type {
  Change,
  Hit,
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
} from './protocol.ts';

/** A question the game server did not answer, with a sentence for the person. */
export class NoAnswer extends Error {}

/**
 * The only way to the game server. Whoever implements it knows about rooms, keys and frames; the
 * rest of the site does not. Questions fail with `NoAnswer`.
 */
export interface Connection {
  readonly phase: Phase;
  listen(hear: (news: News) => void): () => void;
  start(): Promise<Start>;
  page(place: Place): Promise<PageAnswer>;
  list(place: Place, query: Query, signal: AbortSignal): Promise<Rows>;
  /** Players and groups the server knows. */
  people(text: string, signal: AbortSignal): Promise<readonly Option[]>;
  find(): Promise<readonly Hit[]>;
  /** Sends the changes once. Everything of one plugin happens or nothing. */
  save(changes: readonly Change[], tell: (step: SaveStep) => void): Promise<readonly SaveResult[]>;
  remove(place: Place): Promise<void>;
  end(): void;
  /** Unsaved changes over a reload of the page. Nothing of it may be readable without a session. */
  readonly kept: { read(): string | null; write(text: string | null): void };
}
