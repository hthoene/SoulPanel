import { CopyButton } from '@slop2gether/react/copy-button';
import type { ReactNode } from 'react';
import { Logo } from '../parts/icons.tsx';

/** What is outside of a session. */
export function Door({
  early = false,
  children,
}: {
  /** Nothing is heard yet. */
  readonly early?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <main className={early ? 'sp-door sp-door-early' : 'sp-door'}>
      <p className="sp-brand">
        <Logo /> SoulPanel
      </p>
      {children}
    </main>
  );
}

export function Command({ text }: { readonly text: string }) {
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
    <Door early={!again}>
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
