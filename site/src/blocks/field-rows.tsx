import type { Where } from '../fields/use-field.ts';
import { isHalf } from '../fields/register.ts';
import type { Field, Item, Verb } from '../protocol.ts';
import { isField } from '../protocol.ts';
import { Items } from './item.tsx';

/** Things in their order, with those that follow each other and are alike in one run. */
export function runsOf<T>(all: readonly T[], isAlike: (a: T, b: T) => boolean): readonly T[][] {
  const runs: T[][] = [];
  for (const one of all) {
    const last = runs.at(-1);
    if (last?.[0] !== undefined && isAlike(last[0], one)) last.push(one);
    else runs.push([one]);
  }
  return runs;
}

/** Fields stand in rows, and what is between them in the same order. */
export const inRuns = (items: readonly Item[]): readonly (readonly Item[])[] =>
  runsOf(items, (a, b) => isField(a) && isField(b));

/** Fields below each other. Those that need half of the room stand in pairs where there is enough. */
export function FieldRows({
  fields,
  can,
  ...where
}: Where & { readonly fields: readonly Field[]; readonly can: ReadonlySet<Verb> }) {
  const runs = runsOf(fields, (a, b) => isHalf(a) === isHalf(b));
  return (
    <div className="sp-fields">
      {runs.map((run, index) =>
        run.length > 1 && run[0] && isHalf(run[0]) ? (
          <div key={index} className="sp-halves">
            <Items items={run} can={can} {...where} />
          </div>
        ) : (
          <Items key={index} items={run} can={can} {...where} />
        ),
      )}
    </div>
  );
}
