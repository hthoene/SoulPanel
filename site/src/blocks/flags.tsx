import { Card } from '@slop2gether/react/card';
import { Combobox } from '@slop2gether/react/combobox';
import { SettingRow } from '@slop2gether/react/setting-row';
import { useState } from 'react';
import { anchorOf } from '../fields/use-field.ts';
import { usePart } from '../panel.ts';
import { type Block, type Field, isField, type Noun } from '../protocol.ts';
import { readNoun } from '../read/parts.ts';
import { count, keyOf } from '../values.ts';
import { Items } from './item.tsx';
import { blockKind, type BlockProps } from './kind.ts';
import { t } from '../text.ts';

type FlagsBlock = Block & { readonly fields: readonly Field[]; readonly noun: Noun };

function Flags({ block, can, ...where }: BlockProps<FlagsBlock>) {
  const { place } = where;
  const { noun } = block;
  const values = usePart((state) => state.values[keyOf(place)]);
  const drafts = usePart((state) => state.drafts);
  const [added, setAdded] = useState<readonly string[]>([]);

  const shown = block.fields.filter(
    ({ path }) =>
      (values?.get(path)?.value ?? null) !== null ||
      drafts.has(keyOf(place, path)) ||
      added.includes(path),
  );
  // What cannot be set here is not offered.
  const rest = block.fields.filter(
    (field) =>
      !shown.includes(field) &&
      field.kind !== 'unknown' &&
      field.missing === undefined &&
      field.mark !== 'locked',
  );
  const options = rest.map(({ path, title, help, mark }) => ({
    value: path,
    label: title,
    ...(help && { description: help, keywords: help }),
    ...(mark === 'power' && { group: t('Asks for your yes in the game') }),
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
      {block.help && <p className="sp-help">{block.help}</p>}
      <div className="sp-fields">
        <Items items={shown} can={can} {...where} bare />
        {can.has('change') && rest.length > 0 && (
          <div className="sp-field">
            <SettingRow label={t('Set another {one}', { one: noun.one })}>
              <Combobox
                id={`${block.id}-add`}
                placeholder={t('Search {things}', { things: count(rest.length, noun) })}
                options={options}
                searchMode="words"
                emptyMessage={t('There is no such {one}, or it is already set.', { one: noun.one })}
                value=""
                onValueChange={add}
              />
            </SettingRow>
          </div>
        )}
      </div>
      {!can.has('change') && shown.length === 0 && (
        <p className="sp-help">{t('No {one} is set.', { one: noun.one })}</p>
      )}
    </Card>
  );
}

/** Many settings of which few are set: only those are shown, the others are found by searching. */
export const flags = blockKind<FlagsBlock>({
  read: (raw, base, read) => ({
    ...base,
    fields: read(raw, 'blocks').filter(isField),
    noun: readNoun(raw, 'noun', { one: t('setting'), many: t('settings') }),
  }),
  items: ({ fields }) => fields,
  Draw: Flags,
});
