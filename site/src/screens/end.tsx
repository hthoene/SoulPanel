import { CopyButton } from '@slop2gether/react/copy-button';
import { Notice } from '@slop2gether/react/notice';
import { useEntries, usePanel, usePart } from '../panel.ts';
import type { Phase } from '../protocol.ts';

import { ChangeList, changesAsText } from './changes.tsx';
import { Command, Door } from './door.tsx';
import { later, plural, t } from '../text.ts';

type Reason = Extract<Phase, { reason: string }>['reason'];

const NEW_LINK = later('To go on, type this in the game and open the new link:');
const reasons: Readonly<Record<Reason, { readonly title: string; readonly text: string }>> = {
  expired: {
    title: later('This link is over'),
    text: later(
      'A link works for 10 minutes and for one browser. Type this in the game for a new one:',
    ),
  },
  used: {
    title: later('This link was used already'),
    text: later('It works for one browser only. Type this in the game for a new one:'),
  },
  full: {
    title: later('Too many browsers wait at this link'),
    text: later('Somebody else may have it. Type this in the game for a new one:'),
  },
  refused: {
    title: later('This browser was refused'),
    text: later(
      'Somebody answered “no” in the game, or typed a wrong code three times. If that was a mistake, type this for a new link:',
    ),
  },
  elsewhere: {
    title: later('Open in another tab'),
    text: later(
      'This session goes on in the tab you opened last. You can close this one. For a session of its own, type this in the game:',
    ),
  },
  here: { title: later('Session ended'), text: NEW_LINK },
  game: {
    title: later('Session ended in the game'),
    text: later(
      'Somebody ended it with a command. To go on, type this in the game and open the new link:',
    ),
  },
  idle: {
    title: later('Session ended'),
    text: later(
      'Nothing was done here for a while. To go on, type this in the game and open the new link:',
    ),
  },
  stopping: {
    title: later('Your server has ended the session'),
    text: later(
      'It stops, restarts, or loads SoulPanel anew. When it is back, type this in the game and open the new link:',
    ),
  },
  over: { title: later('Session ended'), text: NEW_LINK },
  unconfirmed: {
    title: later('Session closed in this browser'),
    text: later(
      'Your server has not confirmed that it is over. To make sure, type this in the game:',
    ),
  },
  version: {
    title: later('This page does not fit your server'),
    text: later(
      'SoulPanel on your server speaks another version than this page. Bring it up to date, then type this in the game:',
    ),
  },
};

export function EndScreen({ reason }: { readonly reason: Reason }) {
  const { isUnanswered } = usePanel().connection;
  const entries = useEntries();
  const kept = usePart((state) => state.kept);
  const { title, text } = reasons[reason];
  // Only a session that was open can have saved something.
  const wasOpen = usePart((state) => state.start !== undefined);
  const outcome = usePart((state) => state.outcome);
  // The last save may have had no answer any more, or be in force and not on the disk.
  const open = [...(outcome?.problems ?? []), ...(outcome?.waiting ?? [])];

  return (
    <Door>
      <h1>{t(title)}</h1>
      {isUnanswered && !open.length && (
        <Notice
          variant="warning"
          label={t('The session ended before your server said whether this was done.')}
        >
          <p>{t('Look with a new link before you do it again.')}</p>
        </Notice>
      )}
      <p>{t(text)}</p>
      <Command text={reason === 'unconfirmed' ? '/soulpanel end' : '/soulpanel'} />
      {open.map(({ title, text: why }) => (
        <Notice key={title} variant="warning" label={title}>
          <p>{why}</p>
        </Notice>
      ))}
      {entries.length > 0 ? (
        <section className="sp-left-over">
          <Notice
            variant="warning"
            label={plural(
              entries.length,
              '{n} change is still open here',
              '{n} changes are still open here',
            )}
          >
            <p>
              {kept
                ? plural(
                    entries.length,
                    'This browser keeps it sealed. With a new link you find it again and can save.',
                    'This browser keeps them sealed. With a new link you find them again and can save.',
                  )
                : plural(
                    entries.length,
                    'Copy it before you close this page. After that it is gone.',
                    'Copy them before you close this page. After that they are gone.',
                  )}
            </p>
            <CopyButton text={changesAsText(entries)}>{t('Copy as text')}</CopyButton>
          </Notice>
          <ChangeList entries={entries} />
        </section>
      ) : (
        wasOpen &&
        reason !== 'unconfirmed' &&
        !isUnanswered &&
        !open.length && (
          <p className="sp-help">{t('Nothing is left open here. You can close this page.')}</p>
        )
      )}
    </Door>
  );
}
