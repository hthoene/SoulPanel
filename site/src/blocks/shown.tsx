import { Button } from '@slop2gether/react/button';
import { Card } from '@slop2gether/react/card';
import { Skeleton } from '@slop2gether/react/skeleton';
import {
  type ComponentType,
  createContext,
  type ReactNode,
  type RefObject,
  use,
  useEffect,
  useRef,
  useState,
} from 'react';
import { usePanel, usePart } from '../panel.ts';
import type { Block, Place, Value } from '../protocol.ts';
import { at, flag, isFields, number, text, texts } from '../read/parts.ts';
import { t } from '../text.ts';
import { keyOf } from '../values.ts';
import type { Fields } from '../wire/news.ts';
import type { BlockProps } from './kind.ts';

/** Blocks that show something: where it comes from, how it is kept fresh, and the frame around it. */

/** Whoever draws a card says so to what is in it. */
export const InCard = createContext(false);

/** A heading above several cards says so to them. */
export const InChapter = createContext(false);

/** Not faster, whatever the plugin says. */
const LEAST_SECONDS = 2;

type Shown = {
  /** What the block says, with what its value says instead. */
  readonly has: Fields;
  readonly state: 'ready' | 'coming' | 'none';
  readonly problem: string | undefined;
  readonly again: () => void;
};

function useShown({ raw }: Block, place: Place, element: RefObject<HTMLElement | null>): Shown {
  const panel = usePanel();
  const path = text(raw, 'content');
  const value = usePart((state) =>
    path === undefined ? undefined : state.values[keyOf(place)]?.get(path)?.value,
  );
  const canRead = path !== undefined && panel.connection.can.has('read-1');
  const seconds = canRead ? number(raw, 'live') : undefined;
  const isAsked = canRead && flag(raw, 'ask');
  const needed = texts(raw, 'with');
  // As a text, so that it is the same as long as nothing is different.
  const others = usePart(() =>
    isAsked
      ? JSON.stringify(
          needed.map((one) => panel.valueOf(place, one)),
          plain,
        )
      : '',
  );
  const [isSeen, setSeen] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const isFresh = isAsked || seconds !== undefined;

  useEffect(() => {
    if (!isFresh || !element.current) return;
    const watch = new IntersectionObserver((all) => setSeen(all.at(-1)?.isIntersecting === true));
    watch.observe(element.current);
    return () => watch.disconnect();
  }, [isFresh, element]);

  const first = useRef(true);
  useEffect(() => {
    if (!isSeen || path === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    let isOver = false;
    const wait = Math.max(LEAST_SECONDS, seconds ?? 0) * 1000;
    const ask = async () => {
      if (!document.hidden && panel.state.online) {
        const values = Object.fromEntries(needed.map((one) => [one, panel.valueOf(place, one)]));
        const why = await panel.read(place, [path], needed.length ? values : undefined);
        if (isOver) return;
        setProblem(why);
      }
      if (seconds !== undefined) timer = setTimeout(() => void ask(), wait);
    };
    // While somebody types, the last letter counts.
    timer = setTimeout(() => void ask(), isAsked ? (first.current ? 0 : 400) : wait);
    first.current = false;
    return () => {
      isOver = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `others` says what `needed` holds, the place stays
  }, [isSeen, path, seconds, isAsked, others, attempt, panel]);

  const has = path === undefined ? raw : isFields(value) ? { ...raw, ...value } : { ...raw, value };
  return {
    has: has as Fields,
    state:
      path === undefined || (value !== undefined && value !== null)
        ? 'ready'
        : isAsked && !problem
          ? 'coming'
          : 'none',
    problem,
    again: () => setAttempt((before) => before + 1),
  };
}

const plain = (_: string, part: unknown): unknown =>
  typeof part === 'bigint' ? String(part) : part;

export type DisplayProps = {
  readonly has: Fields;
  readonly block: Block;
  readonly place: Place;
};

/** A block that shows something. `named`: it says its title itself. */
export function display(Draw: ComponentType<DisplayProps>, { named = false } = {}) {
  return function Display({ block, place }: BlockProps) {
    const element = useRef<HTMLDivElement>(null);
    const { has, state, problem, again } = useShown(block, place, element);
    return (
      <Frame block={block} named={named} element={element}>
        {problem && (
          <p className="sp-problem">
            {problem} <Button onClick={again}>{t('Try again')}</Button>
          </p>
        )}
        {state === 'ready' && <Draw has={has} block={block} place={place} />}
        {state === 'coming' && <Skeleton />}
        {state === 'none' && !problem && (
          <p className="sp-help">
            {named && `${block.title}: `}
            {t('There is nothing to show yet.')}
          </p>
        )}
      </Frame>
    );
  };
}

/** A card of its own on the page, and a part with a heading inside of one. */
export function Frame({
  block: { id, title, help },
  named = false,
  element,
  children,
}: {
  readonly block: Block;
  readonly named?: boolean;
  readonly element?: RefObject<HTMLDivElement | null>;
  readonly children: ReactNode;
}) {
  const isInside = use(InCard);
  const isBelow = use(InChapter);
  const about = help !== undefined && <p className="sp-help">{help}</p>;
  if (!isInside && title && !named) {
    return (
      <Card
        ref={element}
        id={id}
        className="sp-section"
        heading={title}
        headingAs={isBelow ? 'h3' : 'h2'}
      >
        <InCard value={true}>
          {about}
          <div className="sp-show">{children}</div>
        </InCard>
      </Card>
    );
  }
  return (
    <div ref={element} id={id} className={isInside ? 'sp-show' : 's2g-card sp-tile'}>
      {title && !named && <h3>{title}</h3>}
      {!named && about}
      <InCard value={true}>{children}</InCard>
      {named && about}
    </div>
  );
}

const TONES = {
  info: 'info',
  good: 'success',
  warning: 'warning',
  bad: 'error',
} as const;

/** How a plugin means it. A word that is not known here says nothing. */
export function toneOf(from: Fields): (typeof TONES)[keyof typeof TONES] | undefined {
  const tone = text(from, 'tone') ?? '';
  return Object.hasOwn(TONES, tone) ? TONES[tone as keyof typeof TONES] : undefined;
}

export const valueIn = (from: Fields, name = 'value'): Value => at(from, name) ?? null;
