import { useEffect } from 'react';
import { loadAhead } from './blocks/register.ts';
import { type Panel, PanelContext, usePart } from './panel.ts';
import { CodeScreen, ConnectingScreen, EndScreen, NoLinkScreen } from './screens/door.tsx';
import { Frame } from './screens/frame.tsx';

export function App({ panel }: { readonly panel: Panel }) {
  return (
    <PanelContext value={panel}>
      <Screen />
    </PanelContext>
  );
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

  const isExpected = phase.phase === 'code' || phase.phase === 'open';
  useEffect(() => {
    if (isExpected) loadAhead();
  }, [isExpected]);

  switch (phase.phase) {
    case 'no-link':
      return <NoLinkScreen damaged={phase.damaged} />;
    case 'connecting':
      return <ConnectingScreen again={phase.again} />;
    case 'code':
      return <CodeScreen code={phase.code} />;
    case 'open':
      return <Frame />;
    case 'ended':
      return <EndScreen reason={phase.reason} />;
  }
}
