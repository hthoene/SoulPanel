import { Button } from '@slop2gether/react/button';
import { useState } from 'react';
import { NoAnswer } from '../connection.ts';
import { usePanel } from '../panel.ts';
import type { Value } from '../protocol.ts';
import { t } from '../text.ts';

/** Takes something from the game: where the person stands, or what they have selected there. */
export function FromGame({
  what,
  title,
  set,
}: {
  readonly what: 'position' | 'selection';
  readonly title: string;
  readonly set: (value: Value) => void;
}) {
  const { connection } = usePanel();
  const [state, setState] = useState<{ readonly asking: boolean; readonly problem?: string }>({
    asking: false,
  });
  if (!connection.can.has('here-1')) return null;
  async function ask() {
    setState({ asking: true });
    try {
      set(await connection.here(what));
      setState({ asking: false });
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
      setState({ asking: false, problem: error.message });
    }
  }
  const label = what === 'position' ? t('Where I stand') : t('My selection');
  return (
    <div className="sp-here">
      <Button
        aria-label={`${label}: ${title}`}
        aria-disabled={state.asking || undefined}
        onClick={() => !state.asking && void ask()}
      >
        {label}
      </Button>
      <span className="sp-help" role="status">
        {state.problem}
      </span>
    </div>
  );
}
