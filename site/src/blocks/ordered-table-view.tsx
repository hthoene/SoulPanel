import { ActionMenu, type ActionMenuItem } from '@slop2gether/react/action-menu';
import { Button } from '@slop2gether/react/button';
import { DataTable, TableSelectionCell } from '@slop2gether/react/data-table';
import { EmptyState } from '@slop2gether/react/empty-state';
import { SearchField } from '@slop2gether/react/search-field';
import { SelectionActions } from '@slop2gether/react/selection-actions';
import { SidebarItem } from '@slop2gether/react/sidebar-item';
import { type KeyboardEvent, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Conflict, TextButton } from '../fields/row.tsx';
import type { NumberField } from '../fields/number.tsx';
import { make, NEW, removal, REMOVED } from '../fields/objects.ts';
import { mistake, show } from '../fields/register.ts';
import { useField, type Where } from '../fields/use-field.ts';
import { move, placeOf } from '../order.ts';
import { GripIcon } from '../parts/icons.tsx';
import { useDrag } from '../parts/use-drag.ts';
import { type Entry, useEntries, usePanel, usePart } from '../panel.ts';
import type { Arrangement, Place, Row, Value } from '../protocol.ts';
import { addressOf, useRoute } from '../route.ts';
import { arrangement, count, keyOf, record, same, textOf, typable, readNumber } from '../values.ts';
import { AddRow, ChangeNumbers } from './ordered-table-dialogs.tsx';
import type { BlockProps } from './kind.ts';
import type { OrderedTableBlock } from './ordered-table.ts';
import { t } from '../text.ts';

type Change = Parameters<ReturnType<typeof usePanel>['change']>[0];
type Line = Row & { readonly state?: 'new' | 'removed' };

const NOTHING: readonly Row[] = [];

/** Objects in groups, edited where they stand and moved by dragging, keys or the menu of a row. */
export default function OrderedTable({ block, can, ...where }: BlockProps<OrderedTableBlock>) {
  const { fields, noun, groupNoun } = block;
  const { groups } = block.order;
  const { place, home } = where;
  const panel = usePanel();
  const { query } = useRoute();
  const { value: order, set: setOrder } = useField(where, block.order);
  const drafts = usePart((state) => state.drafts);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [said, setSaid] = useState('');
  const [adding, setAdding] = useState(false);
  const [changing, setChanging] = useState(false);
  const body = useRef<HTMLTableSectionElement>(null);
  const title = groupNoun.many.charAt(0).toUpperCase() + groupNoun.many.slice(1);

  const rows = usePart((state) => {
    const page = state.pages[keyOf(home)];
    return page?.state === 'ready' ? page.answer.rows.get(block.id)?.rows : undefined;
  });
  const editable = can.has('change');
  const canMake = can.has('make') && block.add !== undefined;
  const group = groups.find(({ value }) => value === query.get('group')) ?? groups[0];

  // ---- What is there: the rows of the server, with what is new and removed here
  const lines = new Map<string, Line>((rows ?? NOTHING).map((row) => [row.id, row]));
  const made = [...drafts.values()].filter(
    (draft) => draft.field.path === NEW && keyOf(draft.home) === keyOf(home),
  );
  let wanted: Arrangement = arrangement(order);
  for (const { place: at, value, where: title } of made) {
    const id = at.object ?? '';
    const own = textOf(record(value).group);
    lines.set(id, { id, title, cells: new Map(), state: 'new' });
    if (!placeOf(wanted, id)) wanted = { ...wanted, [own]: [...(wanted[own] ?? []), id] };
  }
  for (const [id, line] of lines) {
    if (drafts.has(keyOf({ ...place, object: id }, REMOVED)))
      lines.set(id, { ...line, state: 'removed' });
  }
  const inGroup = (id: string) => (wanted[id] ?? []).flatMap((one) => lines.get(one) ?? []);
  const words = search.trim().toLowerCase();
  const shown = words
    ? [...lines.values()].filter(({ id, title }) => `${title} ${id}`.toLowerCase().includes(words))
    : inGroup(group?.value ?? '');
  const sortable = editable && !words;

  // ---- Moving
  function moveTo(ids: readonly string[], target: string, behind: string | null) {
    const next = move(wanted, ids, target, behind);
    setOrder(next);
    const [id = ''] = ids;
    const at = placeOf(next, id);
    const name = ids.length === 1 ? (lines.get(id)?.title ?? id) : count(ids.length, noun);
    const groupName = groups.find(({ value }) => value === target)?.label ?? target;
    const text =
      target === group?.value
        ? t('{title}: place {place} of {size}', {
            title: name,
            place: at?.place ?? 0,
            size: next[target]?.length ?? 0,
          })
        : t('{title} moved to {group}', { title: name, group: groupName });
    setSaid(text);
    if (target !== group?.value) {
      setSelected(new Set());
      panel.toast(text, () => setOrder(wanted));
    }
  }

  const toEnd = (ids: readonly string[], target: string) =>
    moveTo(ids, target, (wanted[target] ?? []).findLast((id) => !ids.includes(id)) ?? null);

  function step(id: string, to: 'up' | 'down' | 'top' | 'end') {
    if (!group) return;
    const ids = wanted[group.value] ?? [];
    const index = ids.indexOf(id);
    const last = ids.length - 1;
    if (
      (index === 0 && (to === 'up' || to === 'top')) ||
      (index === last && (to === 'down' || to === 'end'))
    ) {
      return;
    }
    const behind = { up: ids[index - 2], down: ids[index + 1], top: undefined, end: ids[last] }[to];
    // Moving a row takes the focus from what is in it.
    const focused = document.activeElement;
    moveTo([id], group.value, behind ?? null);
    requestAnimationFrame(() => {
      if (focused instanceof HTMLElement && focused.isConnected) focused.focus();
    });
  }

  const { drag, ghost, start } = useDrag({
    rows: () =>
      [...(body.current?.querySelectorAll<HTMLElement>('tr[data-id]') ?? [])].map((element) => ({
        id: element.dataset.id ?? '',
        element,
      })),
    take: (id) =>
      selected.has(id) ? shown.map((line) => line.id).filter((one) => selected.has(one)) : [id],
    onDrop: (ids, { group: target, behind }) => {
      if (!group) return;
      if (target === undefined) moveTo(ids, group.value, behind);
      else if (target !== group.value) toEnd(ids, target);
    },
  });

  function press(event: KeyboardEvent<HTMLElement>, id: string, onGrip = false) {
    if (!sortable || !(event.altKey || onGrip)) return;
    const to = { ArrowUp: 'up', ArrowDown: 'down' }[event.key];
    if (to !== 'up' && to !== 'down') return;
    event.preventDefault();
    event.stopPropagation();
    step(id, to);
  }

  // ---- New and removed
  const at = (line: Line): Where => ({
    place: { ...place, object: line.id },
    home,
    where: line.title,
  });
  const removeAll = (ids: readonly string[]) => {
    const list = ids.flatMap((id) => lines.get(id) ?? []);
    for (const line of list) {
      if (line.state === 'new') panel.undo(keyOf(at(line).place, NEW));
    }
    const old = list.filter((line) => line.state !== 'new');
    if (old.length) {
      panel.changeAll(
        old.map((line) => ({ ...at(line), field: removal, value: true })),
        old.length === 1 && old[0]
          ? t('{title} is removed when you save', { title: old[0].title })
          : t('{things} are removed when you save', { things: count(old.length, noun) }),
      );
    }
    setSelected(new Set());
  };

  function act(line: Line, action: string) {
    if (action === 'up' || action === 'down' || action === 'top' || action === 'end')
      step(line.id, action);
    else if (action === 'remove') removeAll([line.id]);
    else toEnd([line.id], action.replace('to:', ''));
  }

  const chosen = [...selected].filter((id) => lines.has(id) && lines.get(id)?.state !== 'removed');
  const targets = (id?: string): ActionMenuItem[] =>
    groups.map(({ value, label }) => ({
      value: `to:${value}`,
      label,
      disabled: id !== undefined && placeOf(wanted, id)?.group === value,
      disabledReason: t('Is here'),
    }));

  return (
    <div className="sp-ordered">
      <nav className="sp-groups" aria-label={title}>
        <h2>{title}</h2>
        <ul>
          {groups.map(({ value, label }) => (
            <li
              key={value}
              data-drop-group={value}
              data-over={drag?.drop?.group === value && value !== group?.value ? '' : undefined}
              data-target={drag && value !== group?.value ? '' : undefined}
            >
              <SidebarItem
                href={addressOf(place, new URLSearchParams({ group: value }))}
                aria-current={!words && value === group?.value ? 'page' : undefined}
                count={inGroup(value).length}
                onClick={() => {
                  setSearch('');
                  setSelected(new Set());
                }}
              >
                {label}
              </SidebarItem>
            </li>
          ))}
        </ul>
        {sortable && shown.length > 0 && (
          <p className="sp-help sp-wide-only">
            {t('Drag a row onto a {group} to move it there.', { group: groupNoun.one })}
          </p>
        )}
      </nav>

      <div className="sp-ordered-main">
        <div className="sp-table-tools">
          <SearchField
            aria-label={t('Search all {many}', { many: noun.many })}
            placeholder={t('Search all {things}', { things: count(lines.size, noun) })}
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
          {canMake && (shown.length > 0 || words) && (
            <Button onClick={() => setAdding(true)}>{t('Add {one}', { one: noun.one })}</Button>
          )}
        </div>

        {editable && shown.length > 0 && (
          <div className="sp-selection">
            {chosen.length > 0 ? (
              <SelectionActions
                aria-label={t('Chosen {many}', { many: noun.many })}
                count={chosen.length}
                onClear={() => setSelected(new Set())}
              >
                <Button onClick={() => setChanging(true)}>{t('Change numbers …')}</Button>
                <ActionMenu
                  label={t('Move to')}
                  items={targets()}
                  onAction={(action) => toEnd(chosen, action.replace('to:', ''))}
                />
                <Button onClick={() => removeAll(chosen)}>{t('Remove')}</Button>
              </SelectionActions>
            ) : (
              <p className="sp-help">
                {words ? (
                  t('The order can be changed inside a {group}, without a search.', {
                    group: groupNoun.one,
                  })
                ) : (
                  <>
                    {t('Drag a row by its handle to move it.')}{' '}
                    <span className="sp-keys"> {t('Or press Alt and ↑ or ↓ in it.')}</span>
                  </>
                )}
              </p>
            )}
          </div>
        )}

        {shown.length === 0 ? (
          <EmptyState
            heading={
              words
                ? t('No {one} fits', { one: noun.one })
                : t('No {many} here yet', { many: noun.many })
            }
            description={
              words
                ? t('Nothing in any {group} is called “{text}”.', {
                    group: groupNoun.one,
                    text: search.trim(),
                  })
                : block.empty
            }
            action={
              words ? (
                <Button onClick={() => setSearch('')}>{t('Clear search')}</Button>
              ) : (
                canMake && (
                  <Button onClick={() => setAdding(true)}>
                    {t('Add {one}', { one: noun.one })}
                  </Button>
                )
              )
            }
          />
        ) : (
          <DataTable
            caption={
              words
                ? t('Found {many}', { many: noun.many })
                : t('{many} in {group}', { many: noun.many, group: group?.label })
            }
            className="sp-rows"
            role="table"
            data-dragging={drag ? '' : undefined}
          >
            <thead role="rowgroup">
              <tr role="row">
                {sortable && (
                  <th scope="col" role="columnheader" className="sp-grip-cell">
                    <span className="sp-hidden">{t('Move')}</span>
                  </th>
                )}
                {editable && (
                  <TableSelectionCell
                    role="columnheader"
                    selectedIds={selected}
                    onSelectionChange={setSelected}
                    visibleIds={shown.map(({ id }) => id)}
                    label={t('Choose all {many} shown', { many: noun.many })}
                  />
                )}
                <th scope="col" role="columnheader">
                  {noun.one}
                </th>
                {fields.map((field) => (
                  <th key={field.path} scope="col" role="columnheader" data-numeric="">
                    {field.title}
                    {field.unit && ` (${field.unit})`}
                  </th>
                ))}
                {editable && (
                  <th scope="col" role="columnheader" className="sp-menu-cell">
                    <span className="sp-hidden">{t('More')}</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody ref={body} role="rowgroup">
              {shown.map((line, index) => (
                <Body
                  key={line.id}
                  line={line}
                  where={at(line)}
                  fields={fields}
                  drop={
                    drag?.drop && drag.drop.group === undefined
                      ? drag.drop.behind === line.id
                        ? 'after'
                        : drag.drop.behind === null && index === 0
                          ? 'before'
                          : undefined
                      : undefined
                  }
                  dragged={drag?.ids.includes(line.id) ?? false}
                  onKeyDown={(event) => press(event, line.id)}
                  grip={
                    sortable && (
                      <td role="cell" className="sp-grip-cell">
                        <button
                          type="button"
                          className="sp-grip"
                          aria-label={t('Move {title}, place {place} of {size}', {
                            title: line.title,
                            place: index + 1,
                            size: shown.length,
                          })}
                          aria-description={t('Arrow up and down move it')}
                          onPointerDown={(event) => start(event, line.id)}
                          onKeyDown={(event) => press(event, line.id, true)}
                        >
                          <GripIcon />
                        </button>
                      </td>
                    )
                  }
                  choose={
                    editable && (
                      <TableSelectionCell
                        role="cell"
                        selectedIds={selected}
                        onSelectionChange={setSelected}
                        rowId={line.id}
                        label={t('Choose {title}', { title: line.title })}
                      />
                    )
                  }
                  group={
                    words
                      ? groups.find(({ value }) => value === placeOf(wanted, line.id)?.group)?.label
                      : undefined
                  }
                  menu={
                    editable && (
                      <td role="cell" className="sp-menu-cell">
                        <ActionMenu
                          iconOnly
                          label={t('More for {title}', { title: line.title })}
                          onAction={(action) => act(line, action)}
                          items={[
                            ...(sortable
                              ? [
                                  { value: 'up', label: t('Move up'), disabled: index === 0 },
                                  {
                                    value: 'down',
                                    label: t('Move down'),
                                    disabled: index === shown.length - 1,
                                  },
                                  {
                                    value: 'top',
                                    label: t('Move to the top'),
                                    disabled: index === 0,
                                  },
                                  {
                                    value: 'end',
                                    label: t('Move to the end'),
                                    disabled: index === shown.length - 1,
                                  },
                                ]
                              : []),
                            {
                              value: 'move',
                              label: t('Move to {group}', { group: groupNoun.one }),
                              children: targets(line.id),
                            },
                            {
                              value: 'remove',
                              label: t('Remove'),
                              variant: 'destructive',
                              separatorBefore: true,
                              disabled: line.state === 'removed',
                            },
                          ]}
                        />
                      </td>
                    )
                  }
                />
              ))}
            </tbody>
          </DataTable>
        )}
        <p role="status" className="sp-hidden">
          {said}
        </p>
      </div>

      {drag && (
        <div ref={ghost} className="sp-ghost" aria-hidden="true">
          {drag.ids.length === 1
            ? lines.get(drag.ids[0] ?? '')?.title
            : count(drag.ids.length, noun)}
        </div>
      )}
      {adding && group && block.add !== undefined && (
        <AddRow
          block={block}
          add={block.add}
          place={place}
          group={group.value}
          taken={new Set(lines.keys())}
          onClose={() => setAdding(false)}
          onAdd={(option, values) => {
            const id = option.value;
            panel.change({
              place: { ...place, object: id },
              home,
              where: option.label,
              field: make,
              value: values,
            });
            setAdding(false);
            setSaid(t('{title} added', { title: option.label }));
          }}
        />
      )}
      {changing && (
        <ChangeNumbers
          noun={noun}
          fields={fields}
          lines={chosen.flatMap((id) => {
            const line = lines.get(id);
            return line
              ? [
                  {
                    id,
                    title: line.title,
                    value: (path: string) =>
                      valueOf(panel.state.drafts, at(line).place, path) ??
                      panel.state.values[keyOf(at(line).place)]?.get(path)?.value,
                  },
                ]
              : [];
          })}
          onClose={() => setChanging(false)}
          onChange={(changes, text) => {
            panel.changeAll(
              changes.flatMap(({ id, field, value }): Change[] => {
                const line = lines.get(id);
                if (!line) return [];
                const draft = drafts.get(keyOf(at(line).place, NEW));
                return draft
                  ? [{ ...draft, value: { ...record(draft.value), [field.path]: value } }]
                  : [{ ...at(line), field, value }];
              }),
              text,
            );
            setChanging(false);
          }}
        />
      )}
    </div>
  );
}

function valueOf(
  drafts: ReturnType<typeof usePanel>['state']['drafts'],
  place: Place,
  path: string,
): Value | undefined {
  return (
    drafts.get(keyOf(place, path))?.value ?? record(drafts.get(keyOf(place, NEW))?.value)[path]
  );
}

function Body({
  line,
  where,
  fields,
  drop,
  dragged,
  onKeyDown,
  grip,
  choose,
  menu,
  group,
}: {
  readonly line: Line;
  readonly where: Where;
  readonly fields: readonly NumberField[];
  readonly drop: 'before' | 'after' | undefined;
  readonly dragged: boolean;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  readonly grip: React.ReactNode;
  readonly choose: React.ReactNode;
  readonly menu: React.ReactNode;
  readonly group: string | undefined;
}) {
  const panel = usePanel();
  const prefix = `${keyOf(where.place)}\n`;
  const problems = useEntries().filter(
    ({ key, issue }) =>
      key.startsWith(prefix) &&
      (issue === 'conflict' || issue === 'mistake' || issue === 'refused'),
  );
  const removed = line.state === 'removed';
  return (
    <>
      <tr
        role="row"
        data-id={line.id}
        data-drop={drop}
        data-dragged={dragged ? '' : undefined}
        data-state={line.state}
        onKeyDown={onKeyDown}
      >
        {grip}
        {choose}
        <th scope="row" role="rowheader">
          <span className="sp-item">
            <svg className="sp-swatch" viewBox="0 0 8 8" aria-hidden="true">
              <rect width="8" height="8" rx="1.5" fill={line.colour ?? '#a7a7a7'} />
            </svg>
            <span>
              <span className="sp-item-name">{line.title}</span>
              <span className="sp-item-help">
                {line.state === 'new' && `${t('New')} · `}
                {group && `${group} · `}
                {removed ? (
                  <>
                    {t('Is removed when you save')}{' '}
                    <TextButton
                      label={t('Keep {title}', { title: line.title })}
                      onClick={() => panel.undo(keyOf(where.place, REMOVED))}
                    >
                      {t('Keep it')}
                    </TextButton>
                  </>
                ) : (
                  line.help
                )}
              </span>
            </span>
          </span>
        </th>
        {fields.map((field) => (
          <NumberCell
            key={field.path}
            field={field}
            where={where}
            isNew={line.state === 'new'}
            fixed={!menu || removed}
          />
        ))}
        {menu}
      </tr>
      {problems.map((entry) => (
        <Problem key={entry.key} entry={entry} />
      ))}
    </>
  );
}

function Problem({ entry }: { readonly entry: Entry }) {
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

function NumberCell({
  field,
  where,
  isNew,
  fixed,
}: {
  readonly field: NumberField;
  readonly where: Where;
  readonly isNew: boolean;
  readonly fixed: boolean;
}) {
  const panel = usePanel();
  const own = useField(where, field);
  const made = useField(where, make);
  const [typing, setTyping] = useState<string>();
  const value = isNew ? (record(made.value)[field.path] ?? null) : own.value;
  const { unit: _, ...plain } = field;
  const none =
    field.none !== undefined && same(value, field.none)
      ? (field.noneTitle ?? t('None'))
      : undefined;
  const calm =
    none !== undefined || value === null
      ? ''
      : typeof value === 'string'
        ? value
        : show(plain, value);

  function set(text: string) {
    const next = text.trim() === '' && field.none !== undefined ? field.none : readNumber(text);
    if (isNew)
      panel.change({ ...where, field: make, value: { ...record(made.value), [field.path]: next } });
    else own.set(next);
  }

  const { entry } = own;
  return (
    <td role="cell" data-numeric="" data-changed={entry ? '' : undefined}>
      <span className="sp-cell-title" aria-hidden="true">
        {field.title}
      </span>
      {fixed ? (
        <span>{show(plain, value)}</span>
      ) : (
        <input
          className="sp-cell"
          inputMode={field.decimals ? 'decimal' : 'numeric'}
          autoComplete="off"
          aria-label={t('{title} of {where}', { title: field.title, where: where.where })}
          aria-invalid={
            entry?.issue === 'mistake' || (isNew && Boolean(mistake(field, value))) || undefined
          }
          placeholder={none ?? field.noneTitle}
          value={typing ?? calm}
          onFocus={(event) => {
            const input = event.currentTarget;
            // At once for the first key, and again because a press sets the caret afterwards.
            flushSync(() => setTyping(none !== undefined ? '' : typable(value)));
            input.select();
            requestAnimationFrame(() => {
              // Somebody quick is in the next cell, and Safari and Firefox would fetch them back.
              if (document.activeElement === input) input.select();
            });
          }}
          onBlur={() => setTyping(undefined)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
            if (event.key === 'Escape' && entry) {
              entry.undo();
              setTyping(typable(entry.draft.was));
            }
          }}
          onChange={(event) => {
            setTyping(event.currentTarget.value);
            set(event.currentTarget.value);
          }}
        />
      )}
      {entry && !fixed && (
        <TextButton
          label={t('Set {title} of {where} back to {was}', {
            title: field.title,
            where: where.where,
            was: entry.was,
          })}
          onClick={entry.undo}
        >
          {t('was {value}', { value: show(plain, entry.draft.was) })}
        </TextButton>
      )}
    </td>
  );
}
