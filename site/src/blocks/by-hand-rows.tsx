import { ActionMenu, type ActionMenuItem } from '@slop2gether/react/action-menu';
import {
  type KeyboardEvent,
  memo,
  type PointerEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { type Arranged, arranged, type ByHand, groupName } from '../by-hand.ts';
import { gripId } from '../fields/use-field.ts';
import { move as moveIn, placeOf } from '../order.ts';
import { GripIcon } from '../parts/icons.tsx';
import { useDrag } from '../parts/use-drag.ts';
import { usePanel, usePart } from '../panel.ts';
import type { Arrangement, Field, Row, Value } from '../protocol.ts';
import { count, keyOf } from '../values.ts';
import { Line } from './table-row.tsx';
import type { Column } from './table.ts';
import { amid, t } from '../text.ts';

/** The row of a heading, among those of objects. No object has such an id. */
const headId = (group: string) => `\n${group}`;

type Step = 'up' | 'down' | 'top' | 'end';
type Actions = {
  readonly press: (event: KeyboardEvent<HTMLElement>, id: string, onGrip: boolean) => void;
  readonly start: (event: PointerEvent<HTMLElement>, id: string) => void;
  readonly act: (id: string, action: string) => void;
};

/** What stands where, with the moves nobody has saved yet. */
export function useArranged(list: ByHand | undefined): Arranged | undefined {
  const drafts = usePart((state) => state.drafts);
  const values = usePart((state) => state.values);
  return useMemo(() => list && arranged(list, { drafts, values }), [list, drafts, values]);
}

/** Objects in the order people give them, moved by dragging, keys or the menu of a row. */
export function ByHandRows({
  list,
  now,
  rows,
  columns,
  edited,
  only,
  ready,
}: {
  readonly list: ByHand;
  readonly now: Arranged;
  readonly rows: readonly Row[];
  readonly columns: readonly Column[];
  readonly edited: ReadonlyMap<string, Field>;
  /** The only group that is shown. */
  readonly only: string | undefined;
  /** Whether all objects are here, so that they can be moved. */
  readonly ready: boolean;
}) {
  const panel = usePanel();
  const body = useRef<HTMLTableSectionElement>(null);
  const [said, setSaid] = useState('');
  const { after, groups } = now;
  const { within } = list;
  const all = new Map(rows.map((row) => [row.id, row]));
  const keys = Object.keys(after).filter((key) => only === undefined || key === only);
  // First those with something in them, as the server lists them.
  const shown = [
    ...keys.filter((key) => after[key]?.length),
    ...(ready ? keys.filter((key) => !after[key]?.length && (key || within?.optional)) : []),
  ];

  useEffect(() => {
    if (ready) panel.knows(list);
  }, [panel, list, ready]);

  function moveTo(ids: readonly string[], group: string, behind: string | null) {
    const [id = ''] = ids;
    const next = moveIn(after, ids, group, behind);
    const title = all.get(id)?.title ?? id;
    const isOther = placeOf(after, id)?.group !== group;
    const name = groupName(list, groups.get(group) ?? null);
    const problem = panel.arrange(
      list,
      next,
      ids,
      isOther ? t('{title} moved to {group}', { title, group: name }) : undefined,
    );
    if (problem !== undefined) {
      panel.toast(problem);
      return;
    }
    const at = placeOf(next, id);
    const place = { title, place: at?.place ?? 0, size: next[group]?.length ?? 0 };
    setSaid(
      isOther
        ? t('{title}: place {place} of {size} in {group}', { ...place, group: name })
        : t('{title}: place {place} of {size}', place),
    );
  }

  function step(id: string, to: Step) {
    const at = placeOf(after, id);
    if (!at || !ready) return;
    const ids = after[at.group] ?? [];
    const index = at.place - 1;
    const near = shown.indexOf(at.group) + (to === 'up' ? -1 : 1);
    const isOut = (to === 'up' && index === 0) || (to === 'down' && index === ids.length - 1);
    // Beyond its group the next one begins.
    const group = isOut ? shown[near] : at.group;
    if (group === undefined) return;
    const others = after[group] ?? [];
    const behind = isOut
      ? to === 'up'
        ? others.at(-1)
        : undefined
      : { up: ids[index - 2], down: ids[index + 1], top: undefined, end: ids.at(-1) }[to];
    if (behind === id || (to === 'top' && index === 0)) return;
    const focused = document.activeElement;
    moveTo([id], group, behind ?? null);
    // Moving a row takes the focus from what is in it.
    requestAnimationFrame(() => {
      if (focused instanceof HTMLElement && focused.isConnected) {
        focused.focus({ preventScroll: true });
        focused.closest('tr')?.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  const { drag, ghost, start } = useDrag({
    rows: () =>
      [...(body.current?.querySelectorAll<HTMLElement>('tr[data-id]') ?? [])].map((element) => ({
        id: element.dataset.id ?? '',
        element,
      })),
    take: (id) => [id],
    onDrop: (ids, { behind }) => {
      const heading = behind === null ? shown[0] : shown.find((key) => headId(key) === behind);
      if (heading !== undefined) moveTo(ids, heading, null);
      else if (behind !== null) moveTo(ids, placeOf(after, behind)?.group ?? '', behind);
    },
  });

  const latest: Actions = {
    start: (event, id) => {
      if (ready) start(event, id);
    },
    press: (event, id, onGrip) => {
      if (!ready || !(event.altKey || onGrip)) return;
      const to = { ArrowUp: 'up', ArrowDown: 'down' }[event.key];
      if (to !== 'up' && to !== 'down') return;
      event.preventDefault();
      event.stopPropagation();
      step(id, to);
    },
    act: (id, action) => {
      if (action === 'undo') {
        const { place } = list;
        const own = keyOf({ ...place, object: id });
        panel
          .entries()
          .find(({ draft }) => draft.move && keyOf(draft.place) === own)
          ?.undo();
      } else if (action.startsWith('to:')) {
        const group = action.slice(3);
        const last = (after[group] ?? []).findLast((one) => one !== id);
        moveTo([id], group, last ?? null);
      } else step(id, action as Step);
    },
  };
  const actions = useStable(latest);

  const heads = Boolean(within);
  const targets = useTargets(list, groups);
  const dropAt = drag?.drop?.behind;
  return (
    <>
      <tbody ref={body} data-dragging={drag ? '' : undefined}>
        {shown.flatMap((key) => {
          const ids = after[key] ?? [];
          const head = heads && (
            <tr
              key={headId(key)}
              className="sp-group-row"
              data-id={headId(key)}
              data-drop={
                dropAt === headId(key) || (dropAt === null && key === shown[0])
                  ? 'after'
                  : undefined
              }
            >
              <th scope="colgroup" colSpan={columns.length + 3}>
                {groupName(list, groups.get(key) ?? null)}
                <span>{ids.length ? count(ids.length, list.noun) : t('Nothing here yet')}</span>
              </th>
            </tr>
          );
          return [
            head,
            ...ids.flatMap((id, index) => {
              const row = all.get(id);
              if (!row) return [];
              return [
                <HandLine
                  key={id}
                  list={list}
                  row={row}
                  columns={columns}
                  edited={edited}
                  place={index + 1}
                  size={ids.length}
                  group={key}
                  value={groups.get(key) ?? null}
                  targets={targets}
                  ready={ready}
                  drop={
                    dropAt === id
                      ? 'after'
                      : !heads && dropAt === null && index === 0
                        ? 'before'
                        : undefined
                  }
                  dragged={drag?.ids.includes(id) ?? false}
                  actions={actions}
                />,
              ];
            }),
          ];
        })}
      </tbody>
      {createPortal(
        <>
          {drag && (
            <div ref={ghost} className="sp-ghost" aria-hidden="true">
              {all.get(drag.ids[0] ?? '')?.title}
            </div>
          )}
          <p role="status" className="sp-hidden">
            {said}
          </p>
        </>,
        document.body,
      )}
    </>
  );
}

/** Where the menu of a row leads. The same list as long as the groups are the same. */
function useTargets(list: ByHand, groups: Arranged['groups']): readonly ActionMenuItem[] {
  const { within } = list;
  const next = within
    ? [...groups]
        .filter(([key]) => key || within.optional)
        .map(([key, value]) => ({ value: `to:${key}`, label: groupName(list, value) }))
    : [];
  const text = JSON.stringify(next);
  return useMemo(() => JSON.parse(text) as readonly ActionMenuItem[], [text]);
}

/** The same functions each time, so that a row is only drawn again if something in it changes. */
function useStable(latest: Actions): Actions {
  const now = useRef(latest);
  useLayoutEffect(() => {
    now.current = latest;
  });
  return useMemo(
    () => ({
      start: (...all) => now.current.start(...all),
      press: (...all) => now.current.press(...all),
      act: (...all) => now.current.act(...all),
    }),
    [],
  );
}

const HandLine = memo(function HandLine({
  list,
  row,
  columns,
  edited,
  place,
  size,
  group,
  value,
  targets,
  ready,
  drop,
  dragged,
  actions,
}: {
  readonly list: ByHand;
  readonly row: Row;
  readonly columns: readonly Column[];
  readonly edited: ReadonlyMap<string, Field>;
  readonly place: number;
  readonly size: number;
  readonly group: string;
  /** The value that puts it there. */
  readonly value: Value;
  readonly targets: readonly ActionMenuItem[];
  readonly ready: boolean;
  readonly drop: 'before' | 'after' | undefined;
  readonly dragged: boolean;
  readonly actions: Actions;
}) {
  const { id, title } = row;
  const { within } = list;
  const key = usePart(({ drafts }) =>
    [list.number.path, ...(within ? [within.path] : [])]
      .map((path) => keyOf({ ...list.place, object: id }, path))
      .find((one) => drafts.get(one)?.move?.kind === 'moved'),
  );
  const move = usePart(({ drafts }) => (key === undefined ? undefined : drafts.get(key)?.move));
  const panel = usePanel();
  const isOpen = usePart(
    () =>
      key !== undefined &&
      panel.entries().some((entry) => entry.key === key && entry.issue === 'conflict'),
  );
  // It may stand in another group than on the server.
  const cells = within && new Map(row.cells);
  const known = within && row.cells.get(within.path);
  if (within && known) cells?.set(within.path, { ...known, value });
  const items: ActionMenuItem[] = [
    ...(move === undefined ? [] : [{ value: 'undo', label: t('Undo the move') }]),
    { value: 'up', label: t('Move up'), disabled: place === 1 && !targets.length },
    { value: 'down', label: t('Move down'), disabled: place === size && !targets.length },
    { value: 'top', label: t('Move to the top'), disabled: place === 1 },
    { value: 'end', label: t('Move to the end'), disabled: place === size },
    ...(targets.length > 1
      ? [
          {
            value: 'move',
            label: t('Move to another {group}', { group: within && amid(within.title) }),
            children: targets.map((one) => ({
              ...one,
              disabled: one.value === `to:${group}`,
              disabledReason: t('Is here'),
            })),
          },
        ]
      : []),
  ];
  return (
    <Line
      row={cells ? { ...row, cells } : row}
      columns={columns}
      edited={edited}
      told={within?.path}
      place={list.place}
      note={
        move &&
        (isOpen
          ? t('Somebody else has moved this as well')
          : t('Was {place}, not saved yet', { place: move.was }))
      }
      drop={drop}
      dragged={dragged}
      onKeyDown={(event) => actions.press(event, id, false)}
      grip={
        <td className="sp-grip-cell">
          <button
            type="button"
            id={gripId(id)}
            className="sp-grip"
            aria-label={t('Move {title}, place {place} of {size}', { title, place, size })}
            aria-description={t('Arrow up and down move it')}
            aria-disabled={ready ? undefined : true}
            onPointerDown={(event) => actions.start(event, id)}
            onKeyDown={(event) => actions.press(event, id, true)}
          >
            <GripIcon />
          </button>
        </td>
      }
      menu={
        <td className="sp-menu-cell">
          <ActionMenu
            iconOnly
            label={t('More for {title}', { title })}
            disabled={!ready}
            items={items}
            onAction={(action) => actions.act(id, action)}
          />
        </td>
      }
    />
  );
});

/** How many objects are shown. */
export const sizeOf = (order: Arrangement, only: string | undefined): number =>
  only === undefined ? Object.values(order).flat().length : (order[only]?.length ?? 0);
