import { type ComponentType, useEffect, useLayoutEffect } from 'react';
import { loadAhead } from './blocks/register.ts';
import type { Connection } from './connection.ts';
import { settleFont } from './font.ts';
import { Panel, PanelContext, usePart } from './panel.ts';
import { Boundary } from './parts/boundary.tsx';
import { EndScreen } from './screens/end.tsx';
import { page } from './screens/page-late.ts';
import { Frame } from './screens/frame.tsx';

/** What is behind the door: the session while it is open, and what is left of it afterwards. */
export function Inside({ panel }: { readonly panel: Panel }) {
  useLayoutEffect(settleFont, []);
  return (
    <PanelContext value={panel}>
      <Boundary>
        <Screen />
      </Boundary>
    </PanelContext>
  );
}

export function makeInside(connection: Connection): ComponentType {
  const panel = new Panel(connection);
  return () => <Inside panel={panel} />;
}

function Screen() {
  const phase = usePart((state) => state.phase);
  // Kept changes come back by themselves. Only what this browser does not keep is worth a question.
  const isAtRisk = usePart((state) => state.drafts.size > 0 && !state.kept);

  useEffect(() => {
    if (!isAtRisk) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener('beforeunload', ask);
    return () => removeEventListener('beforeunload', ask);
  }, [isAtRisk]);

  useEffect(() => {
    void page
      .load()
      .catch(() => undefined)
      .then(loadAhead);
  }, []);

  return phase.phase === 'ended' ? <EndScreen reason={phase.reason} /> : <Frame />;
}
