import { useCallback, useEffect, useState } from 'react';
import { NoAnswer } from '../connection.ts';
import { usePanel, usePart } from '../panel.ts';
import type { News, SaveStep } from '../protocol.ts';
import { t } from '../text.ts';
import type { Fields } from '../wire/news.ts';

type Of = Extract<News, { kind: 'people' }>['of'];

/**
 * An answer that is asked for again when the game server says it is another one by now, or when the
 * connection is back. `key` says what is asked; what was there stays until the next one is.
 */
export function useAsked(key: string, question: Fields, of?: Of) {
  const { connection } = usePanel();
  const online = usePart((state) => state.online);
  const [attempt, setAttempt] = useState(0);
  const [found, setFound] = useState<{ key: string; answer?: Fields; error?: NoAnswer }>();
  const again = useCallback(() => setAttempt((before) => before + 1), []);

  useEffect(
    () =>
      connection.listen((news) => {
        if (news.kind === 'people' && news.of === of) again();
      }),
    [connection, of, again],
  );

  useEffect(() => {
    if (!online) return;
    const abort = new AbortController();
    connection.ask(question, abort.signal).then(
      (answer) => setFound({ key, answer }),
      (error: unknown) => {
        if (abort.signal.aborted || !(error instanceof NoAnswer)) return;
        setFound((before) => ({ ...(before?.key === key ? before : { key }), error }));
      },
    );
    return () => abort.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` says all that is asked
  }, [connection, online, attempt, key]);

  return { ...(found?.key === key ? found : undefined), again };
}

/** Sends something that changes values, and says in words how it goes and what was wrong. */
export function useSending() {
  const { connection } = usePanel();
  const [step, setStep] = useState<SaveStep>();
  const [problem, setProblem] = useState<string>();
  /** `needsResults`: without the word of a single plugin nothing has become of it. */
  async function send(question: Fields, needsResults = true): Promise<boolean> {
    setProblem(undefined);
    setStep({ step: 'checking' });
    try {
      const { results } = await connection.send(question, setStep);
      const wrong = results.find(({ result }) => result !== 'saved' && result !== 'in-force');
      if (!wrong && (results.length > 0 || !needsResults)) return true;
      setProblem(
        [wrong?.at.find((one) => one.text)?.text, wrong?.text].find(Boolean) ??
          (wrong?.result === 'conflict'
            ? t('Somebody else has changed the same value.')
            : wrong?.result === 'refused'
              ? t('The plugin did not take it.')
              : t('It is not certain whether this was saved. Look at the values again.')),
      );
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
      setProblem(error.message);
    } finally {
      setStep(undefined);
    }
    return false;
  }
  return { step, problem, send };
}
