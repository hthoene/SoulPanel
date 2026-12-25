import { CopyButton } from '@slop2gether/react/copy-button';
import { Notice } from '@slop2gether/react/notice';
import type { ReactNode } from 'react';
import { Logo } from '../parts/icons.tsx';
import { useEntries } from '../panel.ts';
import type { Phase } from '../protocol.ts';
import { count } from '../values.ts';
import { ChangeList, changesAsText } from './changes.tsx';

/** What is outside of a session: before it begins and after it has ended. */
function Door({ children }: { readonly children: ReactNode }) {
  return (
    <main className="sp-door">
      <p className="sp-brand">
        <Logo /> SoulPanel
      </p>
      {children}
    </main>
  );
}

function Command({ text }: { readonly text: string }) {
  return (
    <div className="sp-command">
      <code>{text}</code>
      <CopyButton text={text} variant="primary">
        Copy
      </CopyButton>
    </div>
  );
}

export function CodeScreen({ code }: { readonly code: string }) {
  const spoken = code.split('').join(' ');
  return (
    <Door>
      <h1>Is this you?</h1>
      <p>Type this in the game. Then your server opens here by itself.</p>
      <p className="sp-code" role="img" aria-label={`Code ${spoken}`}>
        <span>{code.slice(0, 3)}</span>
        <span>{code.slice(3)}</span>
      </p>
      <Command text={`/soulpanel yes ${code}`} />
      <p className="sp-waiting" role="status">
        <span className="sp-pulse" aria-hidden="true" />
        Waiting for your command
      </p>
      <p className="sp-help">
        You did not ask for this? Close the page. Your server has sent nothing to this browser yet.
      </p>
    </Door>
  );
}

const reasons: Readonly<
  Record<Extract<Phase, { reason: string }>['reason'], { title: string; text: string }>
> = {
  expired: {
    title: 'This link is over',
    text: 'A link works for 10 minutes and for one browser. Type this in the game for a new one:',
  },
  refused: {
    title: 'This browser was refused',
    text: 'Somebody answered “no” in the game, and the link is over. If that was a mistake, type this for a new one:',
  },
  here: { title: 'Session ended', text: 'To go on, type this in the game and open the new link:' },
  game: {
    title: 'Session ended in the game',
    text: 'Somebody ended it with a command. To go on, type this in the game and open the new link:',
  },
  idle: {
    title: 'Session ended',
    text: 'Nothing was done here for 30 minutes. To go on, type this in the game and open the new link:',
  },
};

export function EndScreen({ reason }: { readonly reason: keyof typeof reasons }) {
  const entries = useEntries();
  const { title, text } = reasons[reason];
  return (
    <Door>
      <h1>{title}</h1>
      <p>{text}</p>
      <Command text="/soulpanel" />
      {entries.length > 0 ? (
        <section className="sp-left-over">
          <Notice
            variant="warning"
            label={`${count(entries.length, { one: 'change was', many: 'changes were' })} not saved`}
          >
            <p>
              {entries.length === 1
                ? 'Copy it before you close this page. After that it is gone.'
                : 'Copy them before you close this page. After that they are gone.'}
            </p>
            <CopyButton text={changesAsText(entries)}>Copy as text</CopyButton>
          </Notice>
          <ChangeList entries={entries} />
        </section>
      ) : (
        reason !== 'expired' &&
        reason !== 'refused' && (
          <p className="sp-help">Everything you changed was saved. You can close this page.</p>
        )
      )}
    </Door>
  );
}
