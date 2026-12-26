import { useEffect, useRef, useState } from 'react';
import { NoAnswer } from '../connection.ts';
import { CheckIcon } from '../parts/icons.tsx';
import { usePanel } from '../panel.ts';
import type { Done, Item, Pressed, SaveStep } from '../protocol.ts';
import { isField } from '../protocol.ts';
import { addressOf, go } from '../route.ts';
import { saying } from '../screens/saying.ts';
import { plural, t } from '../text.ts';
import type { Where } from '../fields/use-field.ts';
import { Items } from './item.tsx';
import { WorkLine } from './work-views.tsx';

export type Result = Done | NoAnswer;

/** Presses a button of a plugin, and says how far that is. */
export function usePress(where: Where, button: string) {
  const panel = usePanel();
  const [step, setStep] = useState<SaveStep>();
  const [result, setResult] = useState<Result>();
  const [proposed, setProposed] = useState(0);
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);
  return {
    result,
    proposed,
    /** What the server is doing with it, while it does. */
    busy: step && saying(step, (plugin) => panel.title(plugin)),
    forget: () => setResult(undefined),
    press: async (pressed: Pressed): Promise<Result> => {
      setStep({ step: 'saving' });
      setResult(undefined);
      const next = await panel.press(where.place, button, pressed, setStep);
      setStep(undefined);
      setResult(next);
      if (!(next instanceof NoAnswer) && next.kind === 'done' && !pressed.step) {
        setProposed(panel.propose(where, next.values));
        // Whoever has gone on meanwhile stays where they are.
        if (next.link && isHere.current) {
          const { path, ...place } = next.link;
          go(addressOf(place, path === undefined ? undefined : new URLSearchParams({ at: path })));
          if (next.text !== undefined)
            panel.toast(`${panel.title(where.place.plugin)}: ${next.text}`);
        }
      }
      return next;
    },
  };
}

export type Pressing = ReturnType<typeof usePress>;

/** What became of it: a sentence, how far it is, or more blocks. */
export function Outcome({
  pressing: { result, proposed, busy },
  ...where
}: Where & { readonly pressing: Pick<Pressing, 'result' | 'proposed' | 'busy'> }) {
  if (busy !== undefined) return <p className="sp-help">{busy}</p>;
  if (!result) return null;
  if (result instanceof NoAnswer) return <p className="sp-problem">{result.message}</p>;
  if (result.kind === 'work') return <WorkLine id={result.id} />;
  if (result.kind === 'ask') return null;
  const items = result.items.filter((item: Item) => !isField(item));
  return (
    <>
      <p className="sp-done">
        <CheckIcon />
        <span>
          {result.text ?? t('Done')}
          {proposed > 0 && (
            <span className="sp-help">
              {' '}
              {plural(
                proposed,
                'It proposes {n} change. Look at it and save.',
                'It proposes {n} changes. Look at them and save.',
              )}
            </span>
          )}
        </span>
      </p>
      <Items items={items} can={NOTHING} {...where} />
    </>
  );
}

const NOTHING = new Set<never>();
