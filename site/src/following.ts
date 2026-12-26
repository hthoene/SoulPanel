import { NoAnswer } from './connection.ts';
import { kindOf, mistake } from './fields/register.ts';
import type { Panel, State } from './panel.ts';
import type { Place, Stamped } from './protocol.ts';
import { t } from './text.ts';
import { keyOf } from './values.ts';
import type { Fields } from './wire/news.ts';

/** After the last letter in one of the values something follows from. */
const WAIT_MS = 400;

/** What a value would be with what is typed and not saved. Its place in the state is its key. */
export type Followed = {
  readonly now?: Stamped;
  /** Another answer is on its way. */
  readonly isComing: boolean;
  /** Why the saved one has to do. */
  readonly problem?: string;
  /** It may be another answer the next time. */
  readonly canRetry?: boolean;
};

/** Values that follow from the same others, which are asked for together. */
type Group = {
  readonly place: Place;
  readonly needs: readonly string[];
  /** The values, with how often they are drawn. */
  readonly paths: Map<string, number>;
  /** What was asked last, as a text. Empty: nothing is typed. */
  asked: string;
  timer?: ReturnType<typeof setTimeout>;
};

/** For values that cannot be written as JSON. */
const plain = (_: string, part: unknown): unknown =>
  typeof part === 'bigint' ? String(part) : part;

/**
 * Asks what values would be that follow from others, while those are typed. The server answers and
 * keeps nothing; only what was typed is sent, and never what may leave the browser only to be saved.
 */
export class Following {
  readonly #panel: Panel;
  readonly #tell: (followed: State['followed']) => void;
  readonly #groups = new Map<string, Group>();
  #seen: Pick<State, 'drafts' | 'values' | 'online'> | undefined;

  constructor(panel: Panel, tell: (followed: State['followed']) => void) {
    this.#panel = panel;
    this.#tell = tell;
  }

  /** Until the function it gives is called. */
  watch(place: Place, path: string, needs: readonly string[]): () => void {
    const key = keyOf(place, needs.toSorted().join('\n'));
    const known = this.#groups.get(key);
    const group: Group = known ?? { place, needs, paths: new Map<string, number>(), asked: '' };
    this.#groups.set(key, group);
    group.paths.set(path, (group.paths.get(path) ?? 0) + 1);
    this.#look(group);
    return () => {
      const left = (group.paths.get(path) ?? 1) - 1;
      if (left) {
        group.paths.set(path, left);
        return;
      }
      group.paths.delete(path);
      this.#put(group, [path], undefined);
      if (group.paths.size) return;
      clearTimeout(group.timer);
      group.asked = '';
      this.#groups.delete(key);
    };
  }

  /** Something is different on the page. */
  look(): void {
    if (!this.#groups.size) return;
    const { drafts, values, online } = this.#panel.state;
    const seen = this.#seen;
    if (seen?.drafts === drafts && seen.values === values && seen.online === online) return;
    this.#seen = { drafts, values, online };
    for (const group of this.#groups.values()) this.#look(group);
  }

  again(place: Place, path: string): void {
    for (const group of this.#groups.values()) {
      if (keyOf(group.place) !== keyOf(place) || !group.paths.has(path)) continue;
      group.asked = '';
      this.#look(group);
    }
  }

  #typed({ place, needs }: Group) {
    const { drafts } = this.#panel.state;
    return needs.flatMap((path) => {
      const draft = drafts.get(keyOf(place, path));
      // What is hidden is not saved either.
      return draft && this.#panel.isShown(draft.field, place) ? [draft] : [];
    });
  }

  #look(group: Group): void {
    const typed = this.#typed(group);
    if (!typed.length) {
      if (!group.asked) return;
      group.asked = '';
      clearTimeout(group.timer);
      this.#put(group, group.paths.keys(), undefined);
      return;
    }
    const { values, online } = this.#panel.state;
    const own = values[keyOf(group.place)];
    const paths = [...group.paths.keys()];
    const asked = JSON.stringify(
      [
        online,
        typed.map(({ field, value }) => [field.path, value]),
        paths.map((path) => [path, own?.get(path)?.version]),
      ],
      plain,
    );
    if (asked === group.asked) return;
    group.asked = asked;
    clearTimeout(group.timer);
    const { followed } = this.#panel.state;
    this.#put(group, paths, (path) => {
      const now = followed[keyOf(group.place, path)]?.now;
      return { isComing: true, ...(now && { now }) };
    });
    group.timer = setTimeout(() => void this.#ask(group, asked, paths), WAIT_MS);
  }

  async #ask(group: Group, asked: string, paths: readonly string[]): Promise<void> {
    const typed = this.#typed(group);
    const fail = (problem: string, canRetry = false) => {
      // An older answer than the last question says nothing any more.
      if (group.asked === asked) {
        this.#put(group, paths, () => ({ isComing: false, problem, canRetry }));
      }
    };
    for (const { field, value } of typed) {
      const { title } = field;
      if (field.mark === 'power' || kindOf(field)?.secret) {
        fail(t('“{title}” is only sent to be saved.', { title }));
        return;
      }
      const wrong = mistake(field, value);
      if (wrong !== undefined) {
        fail(t('{title}: {text}', { title, text: wrong }));
        return;
      }
    }
    const { connection, state } = this.#panel;
    if (!state.online) {
      fail(t('This waits for the connection.'));
      return;
    }
    const others: Fields = Object.fromEntries(typed.map(({ field, value }) => [field.path, value]));
    try {
      const values = await connection.read(group.place, paths, others);
      if (group.asked !== asked) return;
      this.#put(group, paths, (path) => {
        const now = values.get(path);
        return now
          ? { isComing: false, now }
          : { isComing: false, problem: t('Your server did not say what follows from it.') };
      });
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
      const [said] = error.at.values();
      fail(said ?? error.message, said === undefined);
    }
  }

  #put(
    { place }: Group,
    paths: Iterable<string>,
    make: ((path: string) => Followed) | undefined,
  ): void {
    const { followed } = this.#panel.state;
    const keys = new Map([...paths].map((path) => [keyOf(place, path), path]));
    if (make) {
      const made = [...keys].map(([key, path]) => [key, make(path)] as const);
      this.#tell({ ...followed, ...Object.fromEntries(made) });
    } else if ([...keys.keys()].some((key) => Object.hasOwn(followed, key))) {
      const left = Object.entries(followed).filter(([key]) => !keys.has(key));
      this.#tell(Object.fromEntries(left));
    }
  }
}
