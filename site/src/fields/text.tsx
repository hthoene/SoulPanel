import { TextField as Line } from '@slop2gether/react/text-field';
import { Textarea } from '@slop2gether/react/textarea';
import type { Field, Value } from '../protocol.ts';
import { given, number, text as textAt, shapeOf } from '../read/parts.ts';
import type { Fields } from '../wire/news.ts';
import { numbers, textOf } from '../values.ts';
import { attributes, type ControlProps, fieldKind } from './kind.ts';

export type TextField = Field & {
  /** The word of its shape: `text`, or something the game or the owner knows by a text. */
  readonly shape: string;
  readonly least?: number;
  readonly most?: number;
  readonly registry?: string;
};

/** Shapes whose value is a text. `checked`: only the owner knows what is right. */
const SHAPES = ['text', 'id', 'world', 'color', 'checked'];

function read(raw: Fields, base: Field): TextField | null {
  const { is, shape } = shapeOf(raw);
  if (!SHAPES.includes(is)) return null;
  return {
    ...base,
    shape: is,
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
    return `At most ${numbers.format(most)} characters, now ${numbers.format(letters)}.`;
  }
  if (letters < least) {
    return least === 1 ? 'This cannot be empty.' : `At least ${numbers.format(least)} characters.`;
  }
  if (shape === 'id' && !/^([a-z0-9_.-]+:)?[a-z0-9_./-]+$/.test(textOf(value))) {
    const example = registry === 'item' || registry === 'block' ? 'minecraft:stone' : 'minecraft:…';
    return `Type a name of the game such as ${example}.`;
  }
  return undefined;
}

function shared(props: ControlProps<TextField>) {
  const { field, value, set } = props;
  const isOptional = field.default === undefined;
  return {
    ...attributes(props),
    value: textOf(value),
    placeholder: isOptional ? (field.noneTitle ?? 'Not set') : undefined,
    spellCheck: false,
    onChange: (event: { currentTarget: { value: string } }) => {
      const typed = event.currentTarget.value;
      set(typed === '' && isOptional ? null : typed);
    },
  };
}

const show = (_: Field, value: Value) => textOf(value) || 'empty';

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
  show: () => 'a new one',
  mistake,
  secret: true,
  Control: (props) => (
    <Line
      {...attributes(props)}
      type="password"
      autoComplete="new-password"
      placeholder={props.now?.isSet ? 'Is set. Type a new one' : 'Not set'}
      value={textOf(props.value)}
      onChange={(event) => props.set(event.currentTarget.value || null)}
    />
  ),
});
