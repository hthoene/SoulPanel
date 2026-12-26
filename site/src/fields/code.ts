import type { Fields } from '../wire/news.ts';
import type { Field } from '../protocol.ts';
import { given, text as textAt } from '../read/parts.ts';
import { textOf } from '../values.ts';
import { plural, t } from '../text.ts';
import { fieldKind, late } from './kind.ts';
import { readText, type TextField, textMistake } from './text.ts';

export type CodeField = TextField & { readonly language?: 'json' | 'yaml' | 'html' | 'markdown' };

const LANGUAGES = ['json', 'yaml', 'html', 'markdown'] as const;

function read(raw: Fields, base: Field): CodeField | null {
  const field = readText(raw, base);
  const named = textAt(raw, 'language');
  return field && { ...field, ...given({ language: LANGUAGES.find((one) => one === named) }) };
}

/** Many lines that a program reads, such as a script or JSON. */
export const code = fieldKind<CodeField>({
  read,
  show: (_, value) => {
    const lines = textOf(value).split('\n');
    return lines.length > 1
      ? plural(lines.length, '{n} line', '{n} lines')
      : (lines[0] ?? '') || t('empty');
  },
  mistake: textMistake,
  wide: true,
  Control: late(() => import('./code-view.tsx')),
});
