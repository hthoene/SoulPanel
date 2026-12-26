import type { Field, Option, Value } from '../protocol.ts';
import { given, maps, readOptions, shapeOf, text } from '../read/parts.ts';
import type { Fields } from '../wire/news.ts';
import { items, record, textOf } from '../values.ts';
import { t } from '../text.ts';
import { fieldKind, late } from './kind.ts';

/** Something a rule can ask about, with how it can be compared and what with. */
export type Subject = Option & {
  readonly comparisons: readonly Option[];
  readonly type?: 'text' | 'number';
  readonly options?: readonly Option[];
};
export type RulesField = Field & { readonly subjects: readonly Subject[] };

function readSubjects(raw: Fields): readonly Subject[] {
  return maps(raw, 'subjects').flatMap((one) => {
    const [subject] = readOptions({ all: [one] }, 'all');
    const comparisons = readOptions(one, 'comparisons');
    const words = readOptions(one, 'words');
    if (!subject || !comparisons.length) return [];
    const type = text(one, 'type') === 'number' ? ('number' as const) : undefined;
    return [
      { ...subject, comparisons, ...given({ type }), ...(words.length > 0 && { options: words }) },
    ];
  });
}

function inWords({ subjects }: RulesField, value: Value): string {
  const { match, rules } = record(value);
  const all = items(rules).map((rule) => {
    const { field, is, value: wanted } = record(rule);
    const subject = subjects.find((one) => one.value === field);
    const comparison = subject?.comparisons.find((one) => one.value === is);
    const chosen = subject?.options?.find((one) => one.value === wanted);
    return [
      subject?.label ?? textOf(field),
      comparison?.label ?? textOf(is),
      chosen?.label ?? textOf(wanted),
    ].join(' ');
  });
  return all.join(match === 'any' ? ` ${t('or')} ` : ` ${t('and')} `) || t('always');
}

/** "If all of these are true": `{match: all | any, rules: [{field, is, value}]}`. */
export const rules = fieldKind<RulesField>({
  read: (raw, base) => {
    const subjects = readSubjects(raw);
    return shapeOf(raw).kind === 'record' && subjects.length ? { ...base, subjects } : null;
  },
  show: inWords,
  mistake: (_, value) => {
    const all = items(record(value).rules);
    const open = all.findIndex((rule) => textOf(record(rule).value) === '');
    return open < 0 ? undefined : t('Condition {number} has no value yet.', { number: open + 1 });
  },
  start: () => ({ match: 'all', rules: [] }),
  wide: true,
  Control: late(() => import('./rules-view.tsx')),
});
