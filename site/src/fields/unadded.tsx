import { createContext, type ReactNode, use, useMemo } from 'react';
import type { Field } from '../protocol.ts';
import { t } from '../text.ts';
import { kindOf } from './register.ts';

/**
 * What stands in a line with "Add" and was not added yet, by where in the value the line is. It is
 * kept beside the value: it is not lost, and nothing is made of it that nobody wanted.
 */
export type Unadded = Readonly<Record<string, string>>;

type Desk = {
  readonly all: Unadded;
  readonly note: (all: Unadded) => void;
  /** Where in the value the parts below are. */
  readonly at: string;
};

const DeskContext = createContext<Desk | null>(null);

const useDesk = (): Desk => {
  const found = use(DeskContext);
  if (!found) throw new Error('Nothing above this control keeps what was not added');
  return found;
};

/** Around the control of a whole value. */
export function KeepsUnadded({
  all = NONE,
  note,
  children,
}: Pick<Desk, 'note'> & { readonly all?: Unadded | undefined; readonly children: ReactNode }) {
  return <DeskContext value={{ all, note, at: '' }}>{children}</DeskContext>;
}

const NONE: Unadded = {};

/** Around one part of a value that is made of others. */
export function UnaddedIn({
  part,
  children,
}: {
  readonly part: string | number;
  readonly children: ReactNode;
}) {
  const above = useDesk();
  const own = useMemo(() => ({ ...above, at: `${above.at}\n${part}` }), [above, part]);
  return <DeskContext value={own}>{children}</DeskContext>;
}

export function useUnadded() {
  const { all, note, at } = useDesk();
  return {
    text: all[at] ?? '',
    type: (text: string) => {
      if (text === (all[at] ?? '')) return;
      const { [at]: _, ...others } = all;
      note(text ? { ...others, [at]: text } : others);
    },
    /** To be called when parts go or get another place. `undefined`: it is gone. */
    move: (to: (part: string) => string | number | undefined) => {
      const before = Object.entries(all);
      if (!before.some(([key]) => key.startsWith(`${at}\n`))) return;
      note(
        Object.fromEntries(
          before.flatMap(([key, text]) => {
            if (!key.startsWith(`${at}\n`)) return [[key, text]];
            const [part = '', ...below] = key.slice(at.length + 1).split('\n');
            const next = to(part);
            return next === undefined ? [] : [[[at, next, ...below].join('\n'), text]];
          }),
        ),
      );
    },
  };
}

/** What to do about it, or nothing if there is none. */
export function sayUnadded(field: Field, unadded: Unadded | undefined): string | undefined {
  const [text] = Object.values(unadded ?? NONE);
  if (text === undefined) return undefined;
  return kindOf(field)?.secret
    ? t('Something typed was not added yet. Add it or clear it.')
    : t('“{text}” was not added yet. Add it or clear it.', { text: text.trim() });
}
