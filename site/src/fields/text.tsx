import { TextField as Line } from '@slop2gether/react/text-field';
import { Textarea } from '@slop2gether/react/textarea';
import type { Field, Value } from '../protocol.ts';
import { given, number, text as textAt, shapeOf } from '../read/parts.ts';
import type { Fields } from '../wire/news.ts';
import { textOf } from '../values.ts';
import { attributes, type ControlProps, fieldKind } from './kind.ts';
import { t } from '../text.ts';

export type TextField = Field & {
  /** The kind of its shape: `text`, or something the game or the owner knows by a text. */
  readonly shape: string;
  readonly least?: number;
  readonly most?: number;
  readonly registry?: string;
};

/** Shapes whose value is a text. `checked`: only the owner knows what is right. */
const SHAPES = ['text', 'id', 'world', 'color', 'checked'];

function read(raw: Fields, base: Field): TextField | null {
  const { kind, shape } = shapeOf(raw);
  if (!SHAPES.includes(kind)) return null;
  return {
    ...base,
    shape: kind,
    ...given({
      least: number(shape, 'least'),
      most: number(shape, 'most'),
      registry: textAt(shape, 'registry'),
    }),
  };
}

function mistake({ shape, least = 0, most = Infinity, registry }: TextField, value: Value) {
  // As the owner counts them, which is not what `length` gives.
  const letters = Array.from(textOf(value)).length;
  if (letters > most) {
    return t('At most {most} characters, now {now}.', { most, now: letters });
  }
  if (letters < least) {
    return least === 1 ? t('This cannot be empty.') : t('At least {least} characters.', { least });
  }
  if (shape === 'id' && !/^([a-z0-9_.-]+:)?[a-z0-9_./-]+$/.test(textOf(value))) {
    const example = registry === 'item' || registry === 'block' ? 'minecraft:stone' : 'minecraft:…';
    return t('Type a name of the game such as {example}.', { example });
  }
  return undefined;
}

function shared(props: ControlProps<TextField>) {
  const { field, value, set } = props;
  const isOptional = field.optional;
  return {
    ...attributes(props),
    value: textOf(value),
    placeholder: isOptional ? (field.noneTitle ?? t('Not set')) : undefined,
    spellCheck: false,
    onChange: (event: { currentTarget: { value: string } }) => {
      const typed = event.currentTarget.value;
      set(typed === '' && isOptional ? null : typed);
    },
  };
}

const show = (_: Field, value: Value) => textOf(value) || t('empty');

export const text = fieldKind<TextField>({
  read,
  show,
  mistake,
  Control: (props) => <Line {...shared(props)} />,
});

export const longText = fieldKind<TextField>({
  read,
  show,
  mistake,
  Control: (props) => <Textarea {...shared(props)} rows={1} autoGrow />,
});

/** A password: it can be replaced and is never shown. */
export const secret = fieldKind<TextField>({
  read,
  show: () => t('a new one'),
  mistake,
  secret: true,
  Control: (props) => (
    <Line
      {...attributes(props)}
      type="password"
      autoComplete="new-password"
      placeholder={props.now?.isSet ? t('Is set. Type a new one') : t('Not set')}
      value={textOf(props.value)}
      onChange={(event) => props.set(event.currentTarget.value || null)}
    />
  ),
});
