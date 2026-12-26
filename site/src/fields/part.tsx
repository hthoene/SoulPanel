import { FormField } from '@slop2gether/react/form-field';
import { useId } from 'react';
import type { Field, Names, Place, Value } from '../protocol.ts';
import { at, given, map, text } from '../read/parts.ts';
import type { Fields } from '../wire/news.ts';
import { t } from '../text.ts';
import { kindOf, mistake, readField, show } from './register.ts';

/** Values made of others, and forms that are sent at once, draw each part as a field of its own. */

/** The field for a part of a value, such as one of a record. What is not known here is `unknown`. */
export function readPart(path: string, shape: Fields | undefined, raw: Fields = {}): Field {
  const whole: Fields = { ...raw, path, shape: shape ?? {} };
  const base: Field = {
    kind: 'field',
    path,
    title: text(raw, 'title') ?? path,
    mark: 'normal',
    counts: 'now',
    proposes: false,
    optional: at(raw, 'optional') === true,
    was: [],
    raw: whole,
    ...given({ help: text(raw, 'help'), default: at(raw, 'default') }),
  };
  return readField('field', whole, base) ?? { ...base, kind: 'unknown' };
}

/** What a new value begins with. */
export function startOf(field: Field): Value {
  if (field.default !== undefined) return field.default;
  if (field.optional) return null;
  return kindOf(field)?.start?.(field) ?? null;
}

const MADE: ReadonlySet<string> = new Set(['list', 'record', 'table-of-values']);

type Props = {
  readonly field: Field;
  readonly place: Place;
  readonly value: Value;
  readonly names: Names;
  readonly set: (value: Value, names?: Names) => void;
  /** Mistakes are said only once something was typed. */
  readonly tell: boolean;
  /** What somebody else has found wrong. */
  readonly fault?: string | undefined;
  /** Where the title stands elsewhere. */
  readonly bare?: boolean;
  readonly id?: string | undefined;
};

export function Part({ field, place, value, names, set, tell, fault, bare, id }: Props) {
  const newId = useId();
  const Control = kindOf(field)?.Control;
  // One made of parts says it at the part.
  const own = tell && !MADE.has(field.kind) ? mistake(field, value) : undefined;
  const error = own ?? fault;
  const props = {
    field,
    place,
    value,
    names,
    set,
    now: undefined,
    id: id ?? newId,
    ...((error !== undefined || (tell && MADE.has(field.kind))) && { 'aria-invalid': true }),
  };
  if (!Control) {
    return (
      <div className="sp-shown">
        {!bare && <span>{field.title}</span>}
        <span>
          {show(field, value, names)}{' '}
          <small>{t('Needs a newer SoulPanel site to be changed here')}</small>
        </span>
      </div>
    );
  }
  if (field.kind === 'switch' && !bare) {
    return (
      <div className="sp-switch">
        <label className="sp-check">
          <Control {...props} />
          {field.title}
        </label>
        {field.help && <p className="sp-help">{field.help}</p>}
      </div>
    );
  }
  return (
    <FormField
      className={bare ? 'sp-bare' : undefined}
      label={field.title}
      {...given({ hint: field.help, error })}
    >
      <Control {...props} />
    </FormField>
  );
}

/** The first mistake in the parts of a value, with the name of the part. */
export function mistakeIn(
  parts: readonly { readonly field: Field; readonly value: Value }[],
): string | undefined {
  for (const { field, value } of parts) {
    if (!kindOf(field)) continue;
    const text = mistake(field, value);
    if (text) return t('{title}: {text}', { title: field.title, text });
  }
  return undefined;
}

export const partsOf = (shape: Fields): Fields | undefined => map(shape, 'of');
