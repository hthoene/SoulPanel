import { CopyButton } from '@slop2gether/react/copy-button';
import { Notice } from '@slop2gether/react/notice';
import type { ReactNode } from 'react';
import { Logo } from '../parts/icons.tsx';
import { useEntries, usePart } from '../panel.ts';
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

type Reason = Extract<Phase, { reason: string }>['reason'];

const NEW_LINK = 'To go on, type this in the game and open the new link:';
const reasons: Readonly<Record<Reason, { readonly title: string; readonly text: string }>> = {
  expired: {
    title: 'This link is over',
    text: 'A link works for 10 minutes and for one browser. Type this in the game for a new one:',
  },
  used: {
    title: 'This link was used already',
    text: 'It works for one browser only. Type this in the game for a new one:',
  },
  full: {
    title: 'Too many browsers wait at this link',
    text: 'Somebody else may have it. Type this in the game for a new one:',
  },
  refused: {
    title: 'This browser was refused',
    text: 'Somebody answered “no” in the game, or typed a wrong code three times. If that was a mistake, type this for a new link:',
  },
  elsewhere: {
    title: 'Open in another tab',
    text: 'This session goes on in the tab you opened last. You can close this one. For a session of its own, type this in the game:',
  },
  here: { title: 'Session ended', text: NEW_LINK },
  game: {
    title: 'Session ended in the game',
    text: `Somebody ended it with a command. ${NEW_LINK}`,
  },
  idle: { title: 'Session ended', text: `Nothing was done here for a while. ${NEW_LINK}` },
  stopping: {
    title: 'Your server has ended the session',
    text: 'It stops, restarts, or loads SoulPanel anew. When it is back, type this in the game and open the new link:',
  },
  over: { title: 'Session ended', text: NEW_LINK },
  version: {
    title: 'This page does not fit your server',
    text: 'SoulPanel on your server speaks another version than this page. Bring it up to date, then type this in the game:',
  },
};

/** Somebody opened the page itself, or a link that is not whole. */
export function NoLinkScreen({ damaged }: { readonly damaged: boolean }) {
  return (
    <Door>
      <h1>{damaged ? 'This link is not complete' : 'Set up your server here'}</h1>
      <p>
        {damaged
          ? 'A part of it is missing. Click it in the game again, or type this for a new one:'
          : 'Your server gives you the way in. Type this in the game and click the link:'}
      </p>
      <Command text="/soulpanel" />
    </Door>
  );
}

/** Until the game server is heard. It appears only if that takes a moment. */
export function ConnectingScreen({ again }: { readonly again: boolean }) {
  return (
    <Door>
      <div className="sp-late">
        <h1>{again ? 'Your server cannot be reached' : 'Looking for your server'}</h1>
        <p className="sp-waiting" role="status">
          <span className="sp-pulse" aria-hidden="true" />
          {again ? 'Trying again by itself' : 'This takes a moment'}
        </p>
        {again && (
          <p className="sp-help">
            If your server has just restarted, stay here. Otherwise see in the game what{' '}
            <code>/soulpanel</code> says.
          </p>
        )}
      </div>
    </Door>
  );
}

export function EndScreen({ reason }: { readonly reason: Reason }) {
  const entries = useEntries();
  const kept = usePart((state) => state.kept);
  const { title, text } = reasons[reason];
  // Only a session that was open can have saved something.
  const wasOpen = usePart((state) => state.start !== undefined);
  const outcome = usePart((state) => state.outcome);
  // The last save may have had no answer any more, or be in force and not on the disk.
  const open = [...(outcome?.problems ?? []), ...(outcome?.waiting ?? [])];
  const them = entries.length === 1 ? 'it' : 'them';
  return (
    <Door>
      <h1>{title}</h1>
      <p>{text}</p>
      <Command text="/soulpanel" />
      {open.map(({ title, text: why }) => (
        <Notice key={title} variant="warning" label={title}>
          <p>{why}</p>
        </Notice>
      ))}
      {entries.length > 0 ? (
        <section className="sp-left-over">
          <Notice
            variant="warning"
            label={`${count(entries.length, { one: 'change is', many: 'changes are' })} still open here`}
          >
            <p>
              {kept
                ? `This browser keeps ${them} sealed. With a new link you find ${them} again and can save.`
                : `Copy ${them} before you close this page. After that ${entries.length === 1 ? 'it is' : 'they are'} gone.`}
            </p>
            <CopyButton text={changesAsText(entries)}>Copy as text</CopyButton>
          </Notice>
          <ChangeList entries={entries} />
        </section>
      ) : (
        wasOpen &&
        !open.length && (
          <p className="sp-help">Everything you changed was saved. You can close this page.</p>
        )
      )}
    </Door>
  );
}
