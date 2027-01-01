import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { Part } from '../fields/part.tsx';
import { showOwn } from '../fields/register.ts';
import { KeepsUnadded } from '../fields/unadded.tsx';
import { useField, type Where } from '../fields/use-field.ts';
import { usePanel } from '../panel.ts';
import type { Field, Names } from '../protocol.ts';
import { t } from '../text.ts';

const CONTROL = 'input, select, textarea, button';

/**
 * A value that is changed in its row. A press or Enter opens it, Enter or leaving closes it, Escape
 * brings back what was there. The change waits with all others until somebody saves.
 */
export function EditCell({ field, where }: { readonly field: Field; readonly where: Where }) {
  const panel = usePanel();
  const { key, value, now, draft, entry, set, note } = useField(where, field);
  const [before, setBefore] = useState<typeof draft | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const names: Names = new Map([...(now?.names ?? []), ...(draft?.names ?? [])]);
  const isOpen = before !== null;
  const isSwitch = field.kind === 'switch';

  useEffect(() => {
    if (!isOpen) return;
    const control = box.current?.querySelector<HTMLElement>(CONTROL);
    control?.focus();
    if (control instanceof HTMLInputElement) control.select();
  }, [isOpen]);

  function close() {
    setBefore(null);
    // The button is there again after this.
    setTimeout(() => box.current?.querySelector<HTMLElement>(CONTROL)?.focus());
  }

  function press(event: KeyboardEvent<HTMLElement>) {
    // A list that is open takes both first.
    if (event.defaultPrevented) return;
    const isOther = event.target instanceof HTMLElement && event.target.tagName !== 'INPUT';
    if (event.key === 'Escape') {
      event.stopPropagation();
      if (before) set(before.value, before.names, before.unadded ?? {});
      else panel.undo(key);
      close();
    } else if (event.key === 'Enter' && !isOther) {
      event.preventDefault();
      close();
    }
  }

  const title = t('{title} of {where}', { title: field.title, where: where.where });
  const words = showOwn(field, value, now, names);
  return (
    <div
      ref={box}
      className="sp-edit"
      data-changed={entry ? '' : undefined}
      data-wrong={
        entry && ['mistake', 'refused', 'unadded'].includes(entry.issue ?? '') ? '' : undefined
      }
      onKeyDown={isOpen ? press : undefined}
      onBlur={(event) => {
        if (isOpen && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
          setBefore(null);
        }
      }}
    >
      {isOpen || isSwitch ? (
        <KeepsUnadded all={draft?.unadded} note={note}>
          <Part
            bare
            tell
            field={{ ...field, title }}
            place={where.place}
            value={value}
            names={names}
            set={set}
          />
        </KeepsUnadded>
      ) : (
        <button
          type="button"
          aria-label={t('Change {title}: {value}', { title, value: words })}
          onClick={() => setBefore(draft)}
        >
          {words}
        </button>
      )}
    </div>
  );
}
