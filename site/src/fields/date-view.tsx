import { Button } from '@slop2gether/react/button';
import { DateField as Day } from '@slop2gether/react/date-field';
import { TimeField } from '@slop2gether/react/time-field';
import { t } from '../text.ts';
import { textOf } from '../values.ts';
import type { DateField } from './date.ts';
import { attributes, type ControlProps } from './kind.ts';

export default function DateControl(props: ControlProps<DateField>) {
  const { field, value, set, id } = props;
  const { kind, from, to, zone, optional } = field;
  const [day = '', time = ''] = kind === 'time' ? ['', textOf(value)] : textOf(value).split('T');
  const change = (nextDay: string, nextTime: string) => {
    const next = kind === 'date' ? nextDay : kind === 'time' ? nextTime : `${nextDay}T${nextTime}`;
    set(next === '' || next === 'T' ? (optional ? null : '') : next);
  };
  const limit = (one: string | undefined) => one?.split('T')[0];
  return (
    <div className="sp-date">
      {kind !== 'time' && (
        <Day
          {...attributes(props)}
          value={day}
          {...(from !== undefined && { min: limit(from) ?? from })}
          {...(to !== undefined && { max: limit(to) ?? to })}
          pickerLabel={t('Choose a day for {title}', { title: field.title })}
          {...(optional && kind !== 'date-time' && value !== null && { clearLabel: t('Clear') })}
          onChange={(event) => change(event.currentTarget.value, time)}
        />
      )}
      {kind !== 'date' && (
        <TimeField
          {...attributes(props)}
          id={kind === 'time' ? id : `${id}-time`}
          {...(kind === 'date-time' && {
            'aria-label': t('Time of {title}', { title: field.title }),
          })}
          value={time}
          {...(kind === 'time' && from !== undefined && { min: from })}
          {...(kind === 'time' && to !== undefined && { max: to })}
          {...(optional && kind !== 'date-time' && value !== null && { clearLabel: t('Clear') })}
          onChange={(event) => change(day, event.currentTarget.value)}
        />
      )}
      {kind === 'date-time' && optional && value !== null && (
        <Button aria-label={t('Remove {title}', { title: field.title })} onClick={() => set(null)}>
          {t('Remove')}
        </Button>
      )}
      {zone !== undefined && <p className="sp-help">{t('Time zone: {zone}', { zone })}</p>}
    </div>
  );
}
