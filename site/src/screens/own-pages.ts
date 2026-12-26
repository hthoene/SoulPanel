import type { Panel } from '../panel.ts';
import type { Own } from '../route.ts';
import { later } from '../text.ts';

/** The pages of SoulPanel itself. */
export const OWN_TITLES = {
  proposals: later('Proposals'),
  log: later('Log'),
  sessions: later('Sessions and guests'),
  'settings-file': later('Settings as a file'),
} as const satisfies Readonly<Record<Own, string>>;

/** Those this server has and this person may see. Everybody reads their own lines of the log. */
export function ownPages(panel: Panel): readonly Own[] {
  const { can } = panel.connection;
  return [
    ...(panel.offers('proposals-1', 'proposals') ? ['proposals' as const] : []),
    ...(can.has('log-2') ? ['log' as const] : []),
    ...(panel.offers('sessions-1', 'sessions') || panel.offers('guests-1', 'guests')
      ? ['sessions' as const]
      : []),
    ...(panel.state.start?.plugins.some(({ settings }) => settings.size)
      ? ['settings-file' as const]
      : []),
  ];
}
