import { useEffect } from 'react';
import { type Panel, PanelContext, usePart } from './panel.ts';
import { CodeScreen, EndScreen } from './screens/door.tsx';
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
  const unsaved = usePart((state) => state.drafts.size > 0);

  useEffect(() => {
    if (!unsaved || phase.phase === 'code') return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener('beforeunload', ask);
    return () => removeEventListener('beforeunload', ask);
  }, [unsaved, phase]);

  switch (phase.phase) {
    case 'code':
      return <CodeScreen code={phase.code} />;
    case 'open':
      return <Frame />;
    default:
      return <EndScreen reason={phase.reason} />;
  }
}
