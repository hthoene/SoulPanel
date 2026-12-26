import { ArrowIcon } from '../parts/icons.tsx';
import { outsideOf, whyUnopened } from '../parts/prose.tsx';
import { usePart } from '../panel.ts';
import type { Place } from '../protocol.ts';
import { given, map, text } from '../read/parts.ts';
import { addressOf } from '../route.ts';
import { t } from '../text.ts';
import { exactly } from '../values.ts';
import type { Fields } from '../wire/news.ts';
import type { BlockProps } from './kind.ts';

/** Where a link leads. It names a plugin only if that is another one. */
export function targetOf(to: Fields, { plugin }: Place): Place {
  return {
    plugin: text(to, 'plugin') ?? plugin,
    page: text(to, 'page') ?? '',
    ...given({ object: text(to, 'object') }),
  };
}

/** A way to another page or out of the panel. To what somebody may not see there is none. */
export function LinkView({ block: { id, title, help, raw }, place }: BlockProps) {
  const to = map(raw, 'to');
  const address = text(raw, 'address');
  const target = to && targetOf(to, place);
  const isThere = usePart(({ start }) =>
    start?.plugins.some(
      (one) => one.id === target?.plugin && one.pages.some((page) => page.id === target.page),
    ),
  );
  const more = help !== undefined && <span className="sp-help">{help}</span>;
  if (address !== undefined) {
    const outside = outsideOf(address);
    if (outside === undefined) {
      if (!/^https?:/i.test(address)) return null;
      return (
        <div id={id} className="sp-unopened">
          {title && <strong>{title}</strong>}
          <span className="sp-address">{exactly(address)}</span>
          <span className="sp-help">{whyUnopened(address)}</span>
        </div>
      );
    }
    return (
      <a
        id={id}
        className="sp-way"
        href={outside}
        target="_blank"
        rel="noopener noreferrer nofollow"
      >
        <span>
          <span>{title || t('Another website')}</span>
          {more}
          <span className="sp-address">{outside}</span>
        </span>
        <ArrowIcon />
      </a>
    );
  }
  if (!to || !target || !isThere) return null;
  const block = text(to, 'block');
  const query = block === undefined ? undefined : new URLSearchParams({ at: block });
  return (
    <a id={id} className="sp-way" href={addressOf(target, query)}>
      <span>
        <span>{title || (target.object ?? target.page)}</span>
        {more}
      </span>
      <ArrowIcon />
    </a>
  );
}
