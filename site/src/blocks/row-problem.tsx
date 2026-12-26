import { Conflict } from '../fields/row.tsx';
import { type Entry, usePanel } from '../panel.ts';

/** Below a row: what is wrong with a change in it, and what can be done about that. */
export function Problem({ entry }: { readonly entry: Entry }) {
  const panel = usePanel();
  return (
    <tr role="row" className="sp-row-problem">
      <td role="cell" colSpan={9}>
        {entry.issue === 'conflict' ? (
          <Conflict
            entry={entry}
            keep={() => panel.keepMine(entry.key)}
            take={() => panel.undo(entry.key)}
            after={() => {
              const row = `tr[data-id="${CSS.escape(entry.draft.place.object ?? '')}"]`;
              document.querySelector<HTMLElement>(`${row} input:not([type=checkbox])`)?.focus();
            }}
          />
        ) : (
          <p className="sp-problem">
            {entry.title}: {entry.text}
          </p>
        )}
      </td>
    </tr>
  );
}
