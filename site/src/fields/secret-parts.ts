import type { Field, Value } from '../protocol.ts';
import { t } from '../text.ts';
import { same } from '../values.ts';
import { fieldKind, late } from './kind.ts';
import { mistake, readField } from './register.ts';

export type SecretPartsField = Field & {
  /** What a new one is typed with. */
  readonly of: Field;
};

/** Saved over a secret, it takes everything away. */
export const holdsNothing = (value: Value): boolean =>
  value === null || same(value, {}) || same(value, []);

/** A secret that is no plain text, such as a table: it is typed anew as a whole and never shown. */
export const secretParts = fieldKind<SecretPartsField>({
  read: (raw, base) => {
    const { secret: _, ...open } = raw;
    const of = readField('field', open, { ...base, optional: false });
    return of && { ...base, of };
  },
  show: (_, value) =>
    value === true ? t('Is set') : holdsNothing(value) ? t('empty') : t('a new one'),
  mistake: ({ of }, value) => (value === true ? undefined : mistake(of, value)),
  secret: true,
  wide: true,
  inner: ({ of }) => [of],
  Control: late(() => import('./secret-parts-view.tsx')),
});
