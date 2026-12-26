import { FilterEditor } from '@slop2gether/react/filter-editor';
import type { Value } from '../protocol.ts';
import { t } from '../text.ts';
import { items, record, textOf, typedNumber } from '../values.ts';
import type { ControlProps } from './kind.ts';
import { useRows } from './rows.ts';
import type { RulesField } from './rules.ts';

export default function RulesControl(props: ControlProps<RulesField>) {
  const { field, value, set, id } = props;
  const { subjects } = field;
  const own = record(value);
  const all = items(own.rules);
  const rows = useRows(all.length);
  return (
    <FilterEditor
      id={id}
      aria-label={field.title}
      aria-describedby={props['aria-describedby']}
      fields={subjects}
      value={{
        match: own.match === 'any' ? 'any' : 'all',
        rules: all.map((rule, index) => {
          const { field: subject, is, value: wanted } = record(rule);
          return {
            id: rows.keys[index] ?? '',
            field: textOf(subject),
            comparison: textOf(is),
            value: textOf(wanted),
          };
        }),
      }}
      labels={{
        match: t('Which conditions have to be true'),
        all: t('All'),
        any: t('One is enough'),
        rule: (number) => t('Condition {number}', { number }),
        field: t('What'),
        comparison: t('How'),
        value: t('Value'),
        add: t('Add condition'),
        remove: (number) => t('Remove condition {number}', { number }),
        clear: t('Remove all'),
      }}
      onValueChange={({ match, rules }) => {
        rows.arrange(rules.map((rule) => rule.id));
        const next = rules.map((rule): Value => {
          const before = record(all[rows.keys.indexOf(rule.id)]);
          const isNumber = subjects.find((one) => one.value === rule.field)?.type === 'number';
          // What a newer version keeps beside these stays there.
          return {
            ...before,
            field: rule.field,
            is: rule.comparison,
            value: isNumber ? typedNumber(rule.value) : rule.value,
          };
        });
        set(!next.length && field.optional ? null : { ...own, match, rules: next });
      }}
    />
  );
}
