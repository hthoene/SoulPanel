import { TextLink } from '@slop2gether/react/text-link';
import { t } from '../text.ts';
import { Fragment, type ReactNode } from 'react';

/**
 * Text of a plugin: paragraphs, headings, lists, bold, code and links. Everything else stays what was
 * written. It becomes elements and never HTML, whatever is in it.
 */
export function Words({ text }: { readonly text: string }) {
  return <div className="sp-prose">{blocksOf(text.slice(0, MOST))}</div>;
}

/** Longer ones belong into the documentation. */
const MOST = 20_000;

const ITEM = /^\s*(?:[-*•]|(\d{1,3})[.)])\s+(.*)$/;
const HEADING = /^#{1,4}\s+(.*)$/;

function blocksOf(text: string): ReactNode[] {
  const all: ReactNode[] = [];
  let lines: string[] = [];
  let items: string[] = [];
  let isNumbered = false;
  const flush = () => {
    if (lines.length) all.push(<p key={all.length}>{inline(lines.join('\n'))}</p>);
    if (items.length) {
      const list = items.map((item, index) => <li key={index}>{inline(item)}</li>);
      all.push(isNumbered ? <ol key={all.length}>{list}</ol> : <ul key={all.length}>{list}</ul>);
    }
    lines = [];
    items = [];
  };
  for (const line of text.replaceAll('\r', '').split('\n')) {
    const [, heading] = HEADING.exec(line) ?? [];
    const item = ITEM.exec(line);
    if (heading !== undefined) {
      flush();
      all.push(<h4 key={all.length}>{inline(heading)}</h4>);
    } else if (item) {
      const isNumber = item[1] !== undefined;
      if (lines.length || (items.length && isNumber !== isNumbered)) flush();
      isNumbered = isNumber;
      items.push(item[2] ?? '');
    } else if (!line.trim()) flush();
    else if (items.length) items.push(`${items.pop() ?? ''} ${line.trim()}`);
    else lines.push(line);
  }
  flush();
  return all;
}

const MARKS = /\*\*([^*\n]+)\*\*|`([^`\n]+)`|\[([^[\]\n]+)\]\((https?:\/\/[^\s()]+)\)/g;

function inline(text: string): ReactNode[] {
  const all: ReactNode[] = [];
  let end = 0;
  for (const found of text.matchAll(MARKS)) {
    const [whole, bold, code, title, address] = found;
    all.push(text.slice(end, found.index));
    end = found.index + whole.length;
    if (bold !== undefined) all.push(<strong key={end}>{bold}</strong>);
    else if (code !== undefined) all.push(<code key={end}>{code}</code>);
    else {
      const outside = outsideOf(address ?? '');
      all.push(
        outside === undefined ? (
          <Fragment key={end}>
            {whole}
            {whyUnopened(address ?? '') && (
              <span className="sp-help"> ({whyUnopened(address ?? '')})</span>
            )}
          </Fragment>
        ) : (
          <Outside key={end} address={outside}>
            {title ?? ''}
          </Outside>
        ),
      );
    }
  }
  all.push(text.slice(end));
  return all;
}

/**
 * An address as the browser follows it, so that nothing in it is hidden or turned round. Only http
 * and https are followed. One with a name before an `@` is none either: it is there to look like
 * another website.
 */
export function outsideOf(text: string): string | undefined {
  try {
    const { protocol, username, password, href } = new URL(text);
    return /^https?:$/.test(protocol) && !username && !password ? href : undefined;
  } catch {
    return undefined;
  }
}

/** Why an address that looks like one is only text. Of other kinds nothing has to be said. */
export function whyUnopened(address: string): string | undefined {
  if (!/^https?:/i.test(address) || !URL.canParse(address)) return undefined;
  return t('This address is not opened, because it hides where it leads.');
}

/** Leads away from the panel, so the whole address is there before anybody presses it. */
export function Outside({
  address,
  children,
}: {
  /** As `outsideOf` gives it. */
  readonly address: string;
  readonly children: string;
}) {
  return (
    <>
      <TextLink href={address} target="_blank" rel="noopener noreferrer nofollow">
        {children}
      </TextLink>
      {outsideOf(children) !== address && <span className="sp-address"> ({address})</span>}
    </>
  );
}
