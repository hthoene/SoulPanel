import { Button } from '@slop2gether/react/button';
import { FormField } from '@slop2gether/react/form-field';
import { Select } from '@slop2gether/react/select';
import { SelectionActions } from '@slop2gether/react/selection-actions';
import { useState } from 'react';
import { REMOVED, removal } from '../fields/objects.ts';
import { Part, startOf } from '../fields/part.tsx';
import { mistake } from '../fields/register.ts';
import { KeepsUnadded, sayUnadded, type Unadded } from '../fields/unadded.tsx';
import { Modal } from '../parts/modal.tsx';
import { usePanel } from '../panel.ts';
import type { Fate, Field, Names, Noun, Place, Row, Value } from '../protocol.ts';
import { count, keyOf, same } from '../values.ts';
import { t } from '../text.ts';
import type { ButtonBlock } from './button.ts';
import { useForChosen } from './for-chosen.tsx';

const NO_NAMES: Names = new Map();

/**
 * What can be done with several objects at once. Changes wait with all others until they are saved;
 * the buttons of the plugin do something at once.
 */
export function Several({
  chosen,
  total,
  most,
  fields,
  place,
  noun,
  canRemove,
  buttons,
  onAll,
  onDone,
  onEnd,
}: {
  readonly chosen: ReadonlyMap<string, Row>;
  /** How many the search has found, if that is known. */
  readonly total: number | undefined;
  readonly most: number;
  /** Those that can be changed in a row. */
  readonly fields: readonly Field[];
  readonly place: Place;
  readonly noun: Noun;
  readonly canRemove: boolean;
  /** Those of the plugin. */
  readonly buttons: readonly ButtonBlock[];
  readonly onAll: () => Promise<void>;
  readonly onDone: () => void;
  /** What became of some of them after one of the buttons. */
  readonly onEnd: (each: readonly Fate[]) => void;
}) {
  const panel = usePanel();
  const [isChanging, setChanging] = useState(false);
  const [isFetching, setFetching] = useState(false);
  const rows = [...chosen.values()];
  const own = useForChosen({ buttons, rows, place, noun, onEnd });
  const at = (row: Row) => ({
    place: { ...place, object: row.id },
    home: place,
    where: row.title,
  });

  function remove() {
    const all = rows.filter(({ version }) => version !== undefined);
    panel.takeRows(place, all);
    panel.changeAll(
      all.map((row) => ({ ...at(row), field: removal, value: true })),
      all.length === 1 && all[0]
        ? t('{title} is removed when you save', { title: all[0].title })
        : t('{things} are removed when you save', { things: count(all.length, noun) }),
    );
    onDone();
  }

  return (
    <>
      <SelectionActions
        aria-label={t('With what is selected')}
        count={chosen.size}
        countLabel={(n) => t('{things} selected', { things: count(n, noun) })}
        clearLabel={t('Done')}
        onClear={onDone}
      >
        {total !== undefined && total > chosen.size && total <= most && (
          <Button
            disabled={isFetching}
            onClick={() => {
              setFetching(true);
              void onAll().finally(() => setFetching(false));
            }}
          >
            {t('Select all {n}', { n: total })}
          </Button>
        )}
        {own.buttons}
        {fields.length > 0 && <Button onClick={() => setChanging(true)}>{t('Change …')}</Button>}
        {canRemove && rows.some(({ version }) => version !== undefined) && (
          <Button onClick={remove}>{t('Remove')}</Button>
        )}
      </SelectionActions>
      {own.below}
      {isChanging && (
        <ChangeSeveral
          fields={fields}
          place={place}
          things={count(chosen.size, noun)}
          valueOf={(row, path) => panel.valueOf({ ...place, object: row.id }, path)}
          rows={rows}
          onClose={() => setChanging(false)}
          onChange={(field, value, names) => {
            const open = rows.filter(
              (row) => !panel.state.drafts.has(keyOf({ ...place, object: row.id }, REMOVED)),
            );
            panel.changeAll(
              open.map((row) => ({
                ...at(row),
                field,
                value,
                ...(names.size > 0 && { names }),
              })),
              t('{title} of {things} is changed when you save', {
                title: field.title,
                things: count(open.length, noun),
              }),
            );
            setChanging(false);
          }}
        />
      )}
    </>
  );
}

/** One value for all of them. */
function ChangeSeveral({
  fields,
  place,
  things,
  rows,
  valueOf,
  onChange,
  onClose,
}: {
  readonly fields: readonly Field[];
  readonly place: Place;
  readonly things: string;
  readonly rows: readonly Row[];
  readonly valueOf: (row: Row, path: string) => Value;
  readonly onChange: (field: Field, value: Value, names: Names) => void;
  readonly onClose: () => void;
}) {
  const [path, setPath] = useState(fields[0]?.path);
  const [typed, setTyped] = useState<{ value: Value; names: Names }>();
  const [isTold, setTold] = useState(false);
  const [unadded, setUnadded] = useState<Unadded>({});
  const field = fields.find((one) => one.path === path);
  if (!field) return null;
  const values = rows.map((row) => valueOf(row, field.path));
  const [first = null] = values;
  const isMixed = values.some((one) => !same(one, first));
  const value = typed ? typed.value : isMixed ? startOf(field) : first;
  const open = sayUnadded(field, unadded);
  const wrong = mistake(field, value) !== undefined || open !== undefined;
  return (
    <Modal
      title={t('Change {things}', { things })}
      action={t('Change {things}', { things })}
      onClose={onClose}
      onSubmit={() => {
        if (wrong) setTold(true);
        else onChange(field, value, typed?.names ?? NO_NAMES);
      }}
    >
      {fields.length > 1 && (
        <FormField label={t('What to change')}>
          <Select
            value={field.path}
            onChange={(event) => {
              setPath(event.currentTarget.value);
              setTyped(undefined);
              setUnadded({});
              setTold(false);
            }}
          >
            {fields.map((one) => (
              <option key={one.path} value={one.path}>
                {one.title}
              </option>
            ))}
          </Select>
        </FormField>
      )}
      <KeepsUnadded key={field.path} all={unadded} note={setUnadded}>
        <Part
          field={field}
          place={place}
          value={value}
          names={typed?.names ?? NO_NAMES}
          set={(next, names = NO_NAMES) => setTyped({ value: next, names })}
          tell={isTold || typed !== undefined}
          fault={isTold ? open : undefined}
        />
      </KeepsUnadded>
      <p className="sp-help">
        {isMixed && t('They have different values now.')} {t('Nothing happens before you save.')}
      </p>
    </Modal>
  );
}
