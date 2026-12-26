import { Button } from '@slop2gether/react/button';
import { Notice } from '@slop2gether/react/notice';
import { PageHeader } from '@slop2gether/react/page-header';
import { type ReactNode, useEffect } from 'react';
import type { Own } from '../route.ts';
import { t } from '../text.ts';
import { LogScreen } from './log.tsx';
import { OWN_TITLES } from './own-pages.ts';
import { ProposalsScreen } from './proposals.tsx';
import { SessionsScreen } from './sessions.tsx';
import { SettingsFileScreen } from './settings-file.tsx';

const SCREENS = {
  proposals: ProposalsScreen,
  log: LogScreen,
  sessions: SessionsScreen,
  'settings-file': SettingsFileScreen,
};

/** One of the pages of SoulPanel itself. */
export default function OwnScreen({ own }: { readonly own: Own }) {
  const title = t(OWN_TITLES[own]);
  useEffect(() => {
    document.title = `${title} · SoulPanel`;
    return () => {
      document.title = 'SoulPanel';
    };
  }, [title]);
  const Screen = SCREENS[own];
  return <Screen />;
}

export function OwnHeader({
  title,
  help,
  above,
  actions,
}: {
  readonly title: string;
  readonly help?: ReactNode;
  /** The way back, where there is one. */
  readonly above?: ReactNode;
  readonly actions?: ReactNode;
}) {
  return (
    <div className="sp-page-head">
      {above}
      <PageHeader
        heading={
          <span data-page-title="" tabIndex={-1}>
            {title}
          </span>
        }
        description={help}
        actions={actions}
      />
    </div>
  );
}

/** What could not be loaded, with a second try. */
export function Failed({ text, onAgain }: { readonly text: string; readonly onAgain: () => void }) {
  return (
    <Notice variant="error" label={t('No answer')}>
      <p>{text}</p>
      <Button onClick={onAgain}>{t('Try again')}</Button>
    </Notice>
  );
}
