import { Fragment, useMemo, useState } from 'react';
import { isWide, mistake, show } from '../fields/register.ts';
import { kindOf } from '../fields/register.ts';
import { Part, startOf } from '../fields/part.tsx';
import { KeepsUnadded, sayUnadded, type Unadded } from '../fields/unadded.tsx';
import type { Form } from '../drafts.ts';
import { holds, usePanel, usePart } from '../panel.ts';
import { type Field, isField, type Item, type Names, type Place, type Value } from '../protocol.ts';
import { keyOf } from '../values.ts';
import type { Fields } from '../wire/news.ts';
import { Items } from './item.tsx';
import { blockKinds } from './register.ts';

/** What is sent at once and not with the other changes: the fields of a button, or steps. */

const EMPTY: Form = { values: {}, hidden: {} };
const NO_LINES: NonNullable<Form['unadded']> = {};
const NONE: ReadonlyMap<string, string> = new Map();

export type Filled = ReturnType<typeof useForm>;

/** What was typed is kept until it was sent, also over a reload. */
export function useForm(place: Place, block: string) {
  const panel = usePanel();
  const key = keyOf(place, block);
  const {
    values,
    hidden,
    names = NONE,
    unadded = NO_LINES,
  } = usePart((state) => state.forms[key]) ?? EMPTY;
  const [faults, setFaults] = useState(NONE);
  /** Mistakes are said once somebody wants to go on. */
  const [told, setTold] = useState<ReadonlySet<string>>(new Set());

  return useMemo(() => {
    const typed: Fields = { ...values, ...hidden };
    const valueOf = (field: Field): Value =>
      Object.hasOwn(typed, field.path) ? (typed[field.path] ?? null) : startOf(field);
    /** The fields that are asked for, as the others stand now. */
    const asked = (items: readonly Item[]): readonly Field[] => {
      const all = fieldsAmong(items);
      const now = (path: string) => {
        const field = all.find((one) => one.path === path);
        return field ? valueOf(field) : null;
      };
      return all.filter(({ when }) => !when || holds(when, now));
    };
    const wrong = (field: Field): string | undefined => {
      const open = sayUnadded(field, unadded[field.path]);
      if (open) return open;
      const value = valueOf(field);
      if (value === null) return field.optional ? undefined : mistake(field, '');
      return mistake(field, value) ?? faults.get(field.path);
    };
    return {
      place,
      valueOf,
      asked,
      wrong,
      faults,
      setFaults,
      told,
      isTouched: Object.keys(typed).length > 0 || Object.keys(unadded).length > 0,
      names,
      unadded,
      set: (field: Field, value: Value, own?: Names) => {
        if (faults.has(field.path)) {
          setFaults(new Map([...faults].filter(([path]) => path !== field.path)));
        }
        const isSecret = kindOf(field)?.secret === true;
        panel.fill(key, {
          ...panel.state.forms[key],
          values: isSecret ? values : { ...values, [field.path]: value },
          hidden: isSecret ? { ...hidden, [field.path]: value } : hidden,
          names: own?.size ? new Map([...names, ...own]) : names,
        });
      },
      /** What was typed for a field and not added. */
      note: (field: Field, lines: Unadded) => {
        const { [field.path]: _, ...others } = unadded;
        const before = panel.state.forms[key] ?? EMPTY;
        panel.fill(key, {
          ...before,
          // Listed there, it is not kept in the browser.
          ...(kindOf(field)?.secret && {
            hidden: { [field.path]: valueOf(field), ...before.hidden },
          }),
          unadded: Object.keys(lines).length > 0 ? { ...others, [field.path]: lines } : others,
        });
      },
      /** The first field that is wrong gets the focus. */
      check: (items: readonly Item[]): boolean => {
        const fields = asked(items);
        const first = fields.find((field) => wrong(field) !== undefined);
        setTold(new Set([...told, ...fields.map(({ path }) => path)]));
        if (first) focusPart(first.path);
        return first === undefined;
      },
      /** What is not set is left out. */
      sent: (items: readonly Item[]): Fields =>
        Object.fromEntries(
          asked(items).flatMap((field) => {
            const value = valueOf(field);
            return value === null ? [] : [[field.path, value]];
          }),
        ),
      summary: (items: readonly Item[]) =>
        asked(items).flatMap((field) => {
          const value = valueOf(field);
          if (value === null) return [];
          return [{ field, words: show(field, value, names) }];
        }),
      clear: () => {
        panel.fill(key, undefined);
        setFaults(NONE);
        setTold(new Set());
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` says all that is needed of `place`
  }, [values, hidden, names, unadded, faults, told, key, panel]);
}

export const focusPart = (path: string): void => {
  setTimeout(() => {
    const part = document.getElementById(partId(path));
    (
      part?.querySelector<HTMLElement>('[data-unadded] input') ??
      part?.querySelector<HTMLElement>('input, textarea, select, button')
    )?.focus();
  });
};

const partId = (path: string) => `form:${path}`;

/** Fields of a form lie in sections at most. */
export const fieldsAmong = (items: readonly Item[]): readonly Field[] =>
  items.flatMap((item) =>
    isField(item) ? [item] : fieldsAmong(blockKinds.get(item.kind)?.items?.(item) ?? []),
  );

export function FormItems({
  items,
  form,
}: {
  readonly items: readonly Item[];
  readonly form: Filled;
}) {
  const { place } = form;
  const shown = new Set(form.asked(items));
  return (
    <div className="sp-form">
      {items.map((item) => {
        if (!isField(item)) {
          const inner = blockKinds.get(item.kind)?.items?.(item);
          return (
            <Fragment key={item.id}>
              {inner ? (
                <fieldset>
                  <legend>{item.title}</legend>
                  <FormItems items={inner} form={form} />
                </fieldset>
              ) : (
                <Items items={[item]} can={NOTHING} place={place} home={place} where="" />
              )}
            </Fragment>
          );
        }
        if (!shown.has(item)) return null;
        return (
          <div
            key={item.path}
            id={partId(item.path)}
            data-size={isWide(item) ? undefined : item.size}
          >
            <KeepsUnadded all={form.unadded[item.path]} note={(lines) => form.note(item, lines)}>
              <Part
                field={item}
                place={place}
                value={form.valueOf(item)}
                names={form.names}
                set={(value, own) => form.set(item, value, own)}
                tell={form.told.has(item.path)}
                fault={form.told.has(item.path) ? form.wrong(item) : form.faults.get(item.path)}
              />
            </KeepsUnadded>
          </div>
        );
      })}
    </div>
  );
}

const NOTHING = new Set<never>();
