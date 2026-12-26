import { CodeEditor } from '@slop2gether/react/code-editor';
import { usePart } from '../panel.ts';
import { textOf, keyOf } from '../values.ts';
import type { CodeField } from './code.ts';
import type { ControlProps } from './kind.ts';

/** `line 3: …` or `3:5: …`, as programs say where something is wrong. */
const PLACE = /(?:^|\D)(?:line |zeile )?(\d+)(?::(\d+))?\s*:\s*(.+)/i;

/** What the owner said about the text the last time, at its line if it named one. */
function problemOf(reason: string | undefined, text: string) {
  const [, line, column, message] = PLACE.exec(reason ?? '') ?? [];
  if (!message || Number(line) < 1 || Number(line) > text.split('\n').length) return [];
  return [{ line: Number(line), message, ...(column && { column: Number(column) }) }];
}

export default function CodeControl({
  field,
  place,
  value,
  set,
  id,
  ...props
}: ControlProps<CodeField>) {
  const refused = usePart((state) => state.drafts.get(keyOf(place, field.path))?.refused);
  const text = textOf(value);
  return (
    <CodeEditor
      id={id}
      label={field.title}
      aria-describedby={props['aria-describedby']}
      className="sp-code-field"
      {...(field.language && { language: field.language })}
      value={text}
      wrap
      problems={problemOf(refused, text)}
      onValueChange={(next) => set(next === '' && field.optional ? null : next)}
    />
  );
}
