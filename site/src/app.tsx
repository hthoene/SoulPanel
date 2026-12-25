import { type ComponentType, useEffect, useState, useSyncExternalStore } from 'react';
import type { Connection } from './connection.ts';
import { CodeScreen, ConnectingScreen, NoLinkScreen } from './screens/door.tsx';

/**
 * The door is all that is needed until the code is shown. What lies behind it is fetched while the
 * person types the code.
 */
export function App({
  connection,
  inside,
}: {
  readonly connection: Connection;
  /** Fetches what is behind the door. Called again, it gives the same. */
  readonly inside: () => Promise<ComponentType>;
}) {
  const [listen] = useState(() => (hear: () => void) => connection.listen(hear));
  const phase = useSyncExternalStore(listen, () => connection.phase);
  const [Inside, setInside] = useState<ComponentType>();

  const isExpected = phase.phase !== 'no-link' && phase.phase !== 'connecting';
  useEffect(() => {
    if (isExpected) void inside().then((component) => setInside(() => component));
  }, [isExpected, inside]);

  switch (phase.phase) {
    case 'no-link':
      return <NoLinkScreen damaged={phase.damaged} />;
    case 'code':
      return <CodeScreen code={phase.code} />;
    case 'connecting':
      return <ConnectingScreen again={phase.again} />;
    default:
      return Inside ? <Inside /> : <ConnectingScreen again={false} />;
  }
}
