import { Badge } from '@slop2gether/react/badge';
import { readPart } from '../fields/part.tsx';
import { show } from '../fields/register.ts';
import { linesOf, plainly, wholly } from '../fields/wholly.ts';
import { ArrowIcon } from '../parts/icons.tsx';
import type { Names, Value } from '../protocol.ts';
import { at, given, map, text } from '../read/parts.ts';
import { listed, t } from '../text.ts';
import { items, textOf } from '../values.ts';
import type { Fields } from '../wire/news.ts';

export function namesOf(change: Fields): Names {
  return new Map(
    Object.entries(map(change, 'names') ?? {}).map(([id, name]) => [id, textOf(name)]),
  );
}

/**
 * A change in the words of the server: what it was, what is wanted, and what it is now if that is
 * something else. Somebody decides about it, so nothing of it is left out.
 */
export function Change({ change }: { readonly change: Fields }) {
  const names = namesOf(change);
  const field = readPart(
    text(change, 'path') ?? '',
    map(change, 'shape'),
    given({ title: text(change, 'title'), optional: true }),
  );
  const words = (name: string) => wholly(field, at(change, name) ?? null, names);
  const shown = (name: string) => {
    const lines = linesOf(field, at(change, name) ?? null, names) ?? [];
    if (lines.length < 2) return words(name);
    return (
      <ul>
        {lines.map((line, index) => (
          <li key={index}>{line}</li>
        ))}
      </ul>
    );
  };
  const named = (value: Value | undefined) =>
    listed(items(value).map((one) => plainly(one, names)));
  const told = (one: Value) => (Array.isArray(one) ? named(one) : plainly(one, names));
  const value = at(change, 'value');
  const verb = text(change, 'verb');
  const state = text(change, 'state');
  const titles = map(change, 'titles') ?? {};
  return (
    <div>
      <span className="sp-change-title">
        {verb === 'make' ? t('New') : verb === 'remove' ? t('Delete') : field.title}{' '}
        {(text(change, 'mark') ?? 'power') === 'power' && (
          <Badge variant="warning">{t('Gives power over the server')}</Badge>
        )}
      </span>
      {(verb === 'set' || verb === 'unset') && (
        <div className="sp-change-values">
          <del>{shown('was')}</del>
          <ArrowIcon />
          <span className="sp-hidden">{t('becomes')}</span>
          <ins>{verb === 'unset' ? show(field, null) : shown('value')}</ins>
        </div>
      )}
      {verb === 'add' && <span>{t('add {names}', { names: named(value) })}</span>}
      {verb === 'take' && <span>{t('take away {names}', { names: named(value) })}</span>}
      {verb === 'make' && (
        <ul className="sp-made">
          {Object.entries(map(change, 'value') ?? {}).map(([path, one]) => (
            <li key={path}>
              {text(titles, path) ?? path}: {told(one)}
            </li>
          ))}
        </ul>
      )}
      {state === 'changed' && (
        <p className="sp-remark">
          {verb === 'set' || verb === 'unset'
            ? t('Changed since. Now it is: {value}', { value: words('now') })
            : t('It was changed since this was proposed.')}
        </p>
      )}
      {state === 'gone' && <p className="sp-remark">{t('It is not there any more.')}</p>}
      {state === 'done' && <p className="sp-remark">{t('It is so already.')}</p>}
    </div>
  );
}
