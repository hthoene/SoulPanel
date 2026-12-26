import { Button } from '@slop2gether/react/button';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { NoAnswer } from '../connection.ts';
import { TextButton } from '../fields/row.tsx';
import { CheckIcon } from '../parts/icons.tsx';
import { usePanel } from '../panel.ts';
import type { Fate, Item, Noun, Place, Pressed, Row, Work } from '../protocol.ts';
import { isField } from '../protocol.ts';
import { listed, said, t } from '../text.ts';
import { count } from '../values.ts';
import type { ButtonBlock } from './button.ts';
import { Ask, useBarred } from './button-views.tsx';
import { runsOf } from './field-rows.tsx';
import { Items } from './item.tsx';
import { type Result, usePress } from './pressing.tsx';
import { WorkLine } from './work-views.tsx';

/** So many objects fit into one request. */
const MOST = 100;
/** So many names are read at a glance. */
const FEW = 12;

/** What became of one of them. */
type Told = { readonly row: Row; readonly fate: Fate };

type End = {
  readonly title: string;
  readonly text?: string | undefined;
  readonly items: readonly Item[];
  readonly told: readonly Told[];
};

/** Something that goes on for these. */
type Begun = {
  readonly id: string;
  readonly title: string;
  readonly rows: readonly Row[];
  readonly each: readonly Fate[];
};

/** The objects a button is pressed for, as they were seen when somebody began with it. */
type Asked = { readonly block: ButtonBlock; readonly rows: readonly Row[]; readonly left: number };

const whyNot = (refused: string): string =>
  ({
    'not-found': t('It is not there any more, or you may not see it.'),
    conflict: t('Somebody has changed it meanwhile. Look at it again first.'),
    'not-allowed': t('You may not do this to it.'),
    unknown: t('It is not certain whether this was done. Look at it first.'),
  })[refused] ?? t('The plugin did not say why.');

/** Joins what was asked with what was said. Whoever is not named: nobody can say. */
const tell = (rows: readonly Row[], each: readonly Fate[], other = 'unknown'): readonly Told[] => {
  const said = new Map(each.map((fate) => [fate.object, fate]));
  return rows.map((row) => ({
    row,
    fate: said.get(row.id) ?? { object: row.id, ...(other && { refused: other }) },
  }));
};

/** The end of work: those it was not done to before it began, and what the plugin says of the others. */
function endOf({ rows, each, title }: Begun, { end, said, each: others }: Work): End {
  if (end === 'refused') {
    const refused: Fate = {
      object: '',
      refused: 'plugin',
      ...(said !== undefined && { text: said }),
    };
    const all = rows.map(({ id }) => ({ ...refused, object: id }));
    return { title, items: [], told: tell(rows, [...all, ...others, ...each]) };
  }
  return {
    title,
    items: [],
    told: tell(rows, [...each, ...others], end === 'other' ? 'unknown' : ''),
    text: end === 'unsaved' ? t('In force, but not on the disk') : said,
  };
}

/**
 * Buttons for the objects that are selected in a table: the buttons themselves, and what stands
 * below them. It asks first, naming the objects, and says of each what became of it.
 */
export function useForChosen({
  buttons,
  rows,
  place,
  noun,
  onEnd,
}: {
  readonly buttons: readonly ButtonBlock[];
  /** Those that are selected. */
  readonly rows: readonly Row[];
  readonly place: Place;
  readonly noun: Noun;
  readonly onEnd: (each: readonly Fate[]) => void;
}): { readonly buttons: ReactNode; readonly below: ReactNode } {
  const [asked, setAsked] = useState<Asked>();
  const [isOpen, setOpen] = useState(false);
  const [begun, setBegun] = useState<Begun>();
  const [end, setEnd] = useState<End>();
  const panel = usePanel();
  const result = useRef<HTMLDivElement>(null);
  const isDone = useRef(false);
  useEffect(() => {
    if (isOpen || !isDone.current) return;
    isDone.current = false;
    // The dialog gives the focus back to its button, which may be closed by now.
    result.current?.focus();
  }, [isOpen]);
  const where = { place, home: place, where: '' };
  const pressing = usePress(where, asked?.block.id ?? '');
  const barred = useBarred({}, 'do-2');
  // Without its version nobody could tell whether somebody else has changed it.
  const open = rows.filter(({ version }) => version !== undefined);

  function finish(next: End) {
    setEnd(next);
    onEnd(next.told.map(({ fate }) => fate));
  }

  useEffect(() => {
    if (!begun) return;
    const look = () => {
      const work = panel.state.work.find(({ id }) => id === begun.id);
      if (!work?.end) return;
      stop();
      setBegun(undefined);
      finish(endOf(begun, work));
    };
    const stop = panel.subscribe(look);
    // It may be over already.
    const timer = setTimeout(look);
    return () => {
      stop();
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- it ends once, whatever else is drawn
  }, [panel, begun]);

  async function press({ block, rows: all }: Asked, pressed: Pressed): Promise<Result> {
    const objects = all.map(({ id, version = '' }) => ({ object: id, version }));
    const next = await pressing.press({ ...pressed, objects });
    if (next instanceof NoAnswer || next.kind === 'ask') return next;
    const { title } = block;
    if (next.kind === 'work') setBegun({ id: next.id, title, rows: all, each: next.each });
    else {
      const items = next.items.filter((item) => !isField(item));
      finish({ title, text: next.text, items, told: tell(all, next.each) });
    }
    return next;
  }

  const isBusy = pressing.busy !== undefined || begun !== undefined;
  return {
    buttons: buttons.map((block) => (
      <Button
        key={block.id}
        disabled={barred !== undefined || block.missing !== undefined || isBusy || !open.length}
        aria-describedby={block.missing === undefined ? undefined : `${block.id}-barred`}
        onClick={() => {
          pressing.forget();
          setEnd(undefined);
          setAsked({ block, rows: open.slice(0, MOST), left: Math.max(open.length - MOST, 0) });
          setOpen(true);
        }}
      >
        {t('{title} …', { title: block.title })}
      </Button>
    )),
    below: (
      <>
        {buttons.map((block) => (
          <Barred key={block.id} block={block} />
        ))}
        {barred !== undefined && <p className="sp-help">{barred}</p>}
        <div ref={result} className="sp-told" role="status" tabIndex={-1}>
          {!isOpen && pressing.busy !== undefined && <p className="sp-help">{pressing.busy}</p>}
          {!isOpen && pressing.result instanceof NoAnswer && (
            <p className="sp-problem">{pressing.result.message}</p>
          )}
          {begun && <WorkLine id={begun.id} />}
          {end && <Ended end={end} noun={noun} place={place} />}
        </div>
        {isOpen && asked && (
          <Ask
            block={asked.block}
            heading={t('{title}: {things}', {
              title: asked.block.title,
              things: count(asked.rows.length, noun),
            })}
            place={place}
            pressing={{ ...pressing, press: (pressed) => press(asked, pressed) }}
            onDone={() => {
              setOpen(false);
              isDone.current = true;
            }}
            onClose={() => setOpen(false)}
          >
            <p className="sp-chosen">
              <Names all={asked.rows.map(({ title }) => title)} />
            </p>
            {asked.left > 0 && (
              <p className="sp-help">
                {t(
                  'This goes for {most} at once. The other {things} stay selected, so that you can go on with them.',
                  { most: MOST, things: count(asked.left, noun) },
                )}
              </p>
            )}
            {rows.length > open.length && (
              <p className="sp-help">
                {t('It cannot be done to {things} you have selected.', {
                  things: count(rows.length - open.length, noun),
                })}
              </p>
            )}
            {isPower(asked.block) && (
              <p className="sp-help">{t('Asks for your yes in the game')}</p>
            )}
          </Ask>
        )}
      </>
    ),
  };
}

const isPower = ({ raw }: ButtonBlock) => raw.mark === undefined || raw.mark === 'power';

function Barred({ block }: { readonly block: ButtonBlock }) {
  const barred = useBarred(block, 'do-2');
  if (block.missing === undefined) return null;
  return (
    <p className="sp-help" id={`${block.id}-barred`}>
      {block.title}: {barred}
    </p>
  );
}

/** Names in a sentence. Many of them are only counted until somebody wants to read them. */
function Names({ all }: { readonly all: readonly string[] }) {
  const [isWhole, setWhole] = useState(false);
  if (isWhole || all.length <= FEW) return <strong>{listed(all)}</strong>;
  return (
    <>
      <strong>{said(all.slice(0, FEW).join(', '))}</strong>{' '}
      <TextButton label={t('Show all {n} names', { n: all.length })} onClick={() => setWhole(true)}>
        {t('and {n} more', { n: all.length - FEW })}
      </TextButton>
    </>
  );
}

const reasonOf = ({ refused, text }: Fate): string =>
  text ?? (refused === undefined ? '' : whyNot(refused));

/** Of each what became of it. Those with the same answer stand together. */
function Ended({
  end: { title, text, items, told },
  noun,
  place,
}: {
  readonly end: End;
  readonly noun: Noun;
  readonly place: Place;
}) {
  const done = told.filter(({ fate }) => fate.refused === undefined);
  const not = told.filter(({ fate }) => fate.refused !== undefined);
  return (
    <>
      {done.length > 0 && (
        <>
          <p className="sp-done">
            <CheckIcon />
            <span>
              {t('{title}: done to {things}.', { title, things: count(done.length, noun) })} {text}
            </span>
          </p>
          <Reasons told={done} />
        </>
      )}
      {not.length > 0 && (
        <>
          <p className="sp-problem">
            {t('{title}: not done to {things}.', { title, things: count(not.length, noun) })}
          </p>
          <Reasons told={not} />
          {not.some(({ fate }) => fate.refused !== 'not-found') && (
            <p className="sp-help">{t('What was not done stays selected.')}</p>
          )}
          {!done.length && text !== undefined && <p className="sp-help">{text}</p>}
        </>
      )}
      <Items items={items} can={NOTHING} place={place} home={place} where="" />
    </>
  );
}

const NOTHING = new Set<never>();

function Reasons({ told }: { readonly told: readonly Told[] }) {
  const all = told.toSorted((a, b) => (reasonOf(a.fate) < reasonOf(b.fate) ? -1 : 1));
  return (
    <ul>
      {runsOf(all, (a, b) => reasonOf(a.fate) === reasonOf(b.fate)).map((run) => {
        const reason = run[0] ? reasonOf(run[0].fate) : '';
        return (
          <li key={reason}>
            <Names all={run.map(({ row }) => row.title)} />
            {reason && `: ${reason}`}
          </li>
        );
      })}
    </ul>
  );
}
