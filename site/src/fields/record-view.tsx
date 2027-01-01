import { record } from '../values.ts';
import type { ControlProps } from './kind.ts';
import { Part } from './part.tsx';
import type { RecordField } from './record.ts';
import { mistake } from './register.ts';
import { UnaddedIn } from './unadded.tsx';

export default function RecordControl(props: ControlProps<RecordField>) {
  const { field, place, value, names, set, id } = props;
  const own = record(value);
  return (
    <div className="sp-record" role="group" aria-label={field.title}>
      {field.parts.map((part, index) => {
        const one = own[part.path] ?? null;
        return (
          <UnaddedIn key={part.path} part={part.path}>
            <Part
              id={index ? undefined : id}
              field={part}
              place={place}
              value={one}
              names={names}
              tell={props['aria-invalid'] === true && mistake(part, one) !== undefined}
              set={(next, more) => {
                // Whatever else is in it belongs to a newer version, and stays.
                const { [part.path]: _, ...others } = own;
                set(next === null ? others : { ...own, [part.path]: next }, more);
              }}
            />
          </UnaddedIn>
        );
      })}
    </div>
  );
}
