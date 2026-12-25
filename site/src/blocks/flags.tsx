import { Card } from '@slop2gether/react/card';
import { Combobox } from '@slop2gether/react/combobox';
import { useState } from 'react';
import { FieldRow } from '../fields/row.tsx';
import { anchorOf } from '../fields/use-field.ts';
import { usePart } from '../panel.ts';
import { keyOf } from '../values.ts';
import type { BlockProps } from './register.tsx';

/** Many settings of which few are set: only those are shown, the others are found by searching. */
export function Flags({ block, can, ...where }: BlockProps<'flags'>) {
  const { place } = where;
  const values = usePart((state) => state.values[keyOf(place)]);
  const drafts = usePart((state) => state.drafts);
  const [added, setAdded] = useState<readonly string[]>([]);

  const shown = block.fields.filter(
    ({ path }) =>
      (values?.[path]?.value ?? null) !== null ||
      drafts.has(keyOf(place, path)) ||
      added.includes(path),
  );
  const rest = block.fields.filter((field) => !shown.includes(field));
  const options = rest.map(({ path, title, help, mark }) => ({
    value: path,
    label: title,
    ...(help && { description: help, keywords: help }),
    ...(mark === 'power' && { group: 'Asks for your yes in the game' }),
  }));

  function add(path: string) {
    if (!path) return;
    setAdded([...added, path]);
    // The list closes first and gives the focus back; then it goes to the new flag.
    setTimeout(() => {
      const row = document.getElementById(`${anchorOf(place, path)}-row`);
      row?.scrollIntoView({ block: 'nearest' });
      row?.querySelector<HTMLElement>('input, textarea, select')?.focus();
    });
  }

  return (
    <Card id={block.id} className="sp-section" heading={block.title} headingAs="h2">
      {shown.length > 0 && (
        <div className="sp-fields">
          {shown.map((field) => (
            <FieldRow key={field.path} {...where} field={field} bare />
          ))}
        </div>
      )}
      {can.includes('edit') && rest.length > 0 && (
        <div className="sp-add">
          <label htmlFor={`${block.id}-add`}>Set another flag</label>
          <Combobox
            id={`${block.id}-add`}
            placeholder={`Search ${rest.length} flags`}
            options={options}
            searchMode="words"
            emptyMessage="There is no such flag, or it is already set."
            value=""
            onValueChange={add}
          />
        </div>
      )}
      {!can.includes('edit') && shown.length === 0 && <p className="sp-help">No flag is set.</p>}
    </Card>
  );
}
