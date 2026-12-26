import { CommandPalette } from '@slop2gether/react/command-palette';
import { type RefObject, useEffect, useState } from 'react';
import { NoAnswer } from '../connection.ts';
import { usePanel } from '../panel.ts';
import type { Hit } from '../protocol.ts';
import { addressOf, go } from '../route.ts';
import { t } from '../text.ts';

/** What was found, for which words. */
type Found = { readonly text: string; readonly hits: readonly Hit[]; readonly problem?: string };

/** Finds pages and settings of all plugins by name and explanation. The game server searches. */
export function Search({ dialog }: { readonly dialog: RefObject<HTMLDialogElement | null> }) {
  const { connection } = usePanel();
  const [text, setText] = useState('');
  const [found, setFound] = useState<Found>();

  const words = text.trim();
  useEffect(() => {
    if (!words) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      connection.find(words, abort.signal).then(
        (hits) => setFound({ text: words, hits }),
        (error: unknown) => {
          if (error instanceof NoAnswer && !abort.signal.aborted) {
            setFound({ text: words, hits: [], problem: error.message });
          }
        },
      );
    }, 200);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [connection, words]);

  // What was found before stays until the next answer is there, so that nothing flickers.
  const hits = words ? (found?.hits ?? []) : [];
  const message = !words
    ? t('Type a word, such as “limit” or “greeting”.')
    : found?.text === words
      ? (found.problem ?? t('Nothing has this name.'))
      : t('Asking your server …');
  return (
    <CommandPalette
      ref={dialog}
      label={t('Search settings and pages')}
      searchLabel={t('Search settings and pages')}
      emptyMessage={message}
      onInput={(event) => {
        if (event.target instanceof HTMLInputElement) setText(event.target.value);
      }}
      onClose={() => setText('')}
      items={hits.map(({ place, path, title, help, group }) => ({
        value: addressOf(place, path ? new URLSearchParams({ at: path }) : undefined),
        label: title,
        group,
        ...(help && { description: help }),
        // The server has decided that it fits; the list must not decide again.
        keywords: `${path ?? ''} ${words}`,
      }))}
      onAction={go}
    />
  );
}
