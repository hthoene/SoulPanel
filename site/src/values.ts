import type { Arrangement, Field, Place, Value } from './protocol.ts';

/** The same content, whatever object holds it. */
export function same(a: Value, b: Value): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (isList(a) || isList(b)) {
    return (
      isList(a) && isList(b) && a.length === b.length && a.every((x, i) => same(x, b[i] ?? null))
    );
  }
  const names = Object.keys(a);
  return (
    names.length === Object.keys(b).length &&
    names.every((name) => name in b && same(a[name] ?? null, b[name] ?? null))
  );
}

function isList(value: Value): value is readonly Value[] {
  return Array.isArray(value);
}

/** The texts of a list; anything else is no list and has none. */
export function texts(value: Value | undefined): readonly string[] {
  return value !== undefined && isList(value) ? value.filter((x) => typeof x === 'string') : [];
}

export function record(value: Value | undefined): Readonly<Record<string, Value>> {
  return typeof value === 'object' && value !== null && !isList(value) ? value : {};
}

export function arrangement(value: Value | undefined): Arrangement {
  return Object.fromEntries(
    Object.entries(record(value)).map(([group, ids]) => [group, texts(ids)]),
  );
}

/** A key for a place or a value in it. Only the site itself reads it. */
export function keyOf({ plugin, page, object = '' }: Place, path?: string): string {
  return [plugin, page, object, ...(path === undefined ? [] : [path])].join('\n');
}

const number = new Intl.NumberFormat('en', { maximumFractionDigits: 6 });

export function count(
  value: number,
  noun: { readonly one: string; readonly many: string },
): string {
  return `${number.format(value)} ${value === 1 ? noun.one : noun.many}`;
}

/** Players and groups are named `player:Alex` and `group:builder`. */
export function personName(id: string): string {
  return id.startsWith('group:') ? `Group ${id.slice(6)}` : id.replace(/^player:/, '');
}

/** A value in words, for summaries. */
export function show(field: Field, value: Value | undefined): string {
  if (value === undefined || value === null) {
    return 'none' in field && field.none ? field.none : 'not set';
  }
  switch (field.kind) {
    case 'switch':
      return value === true ? 'on' : 'off';
    case 'secret':
      return 'a new one';
    case 'number': {
      if (typeof value !== 'number') return `“${JSON.stringify(value)}”`;
      if (field.special?.value === value) return field.special.label;
      const text = value.toLocaleString('en', {
        minimumFractionDigits: field.decimals ?? 0,
        maximumFractionDigits: Math.max(field.decimals ?? 0, 6),
      });
      return field.unit ? `${text} ${field.unit}` : text;
    }
    case 'choice':
      return field.options.find((option) => option.value === value)?.label ?? textOf(value);
    case 'choices':
      return (
        texts(value)
          .map((one) => field.options.find((option) => option.value === one)?.label ?? one)
          .join(', ') || 'none'
      );
    case 'people':
      return texts(value).map(personName).join(', ') || 'nobody';
    default:
      return textOf(value) || 'empty';
  }
}

/** A value as text; what is none as its content. */
export function textOf(value: Value | undefined): string {
  if (value === undefined || value === null) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** What is wrong with a value, as far as the description says. The owner checks it again. */
export function mistake(field: Field, value: Value): string | undefined {
  if (value === null) return undefined;
  switch (field.kind) {
    case 'number': {
      const { from = -Infinity, to = Infinity, decimals = 0, special } = field;
      if (typeof value === 'number' && value === special?.value) return undefined;
      const fits =
        typeof value === 'number' &&
        value >= from &&
        value <= to &&
        Math.abs(value - Number(value.toFixed(decimals))) < 1e-9;
      return fits ? undefined : `Type ${rangeText(field)}.`;
    }
    case 'text': {
      const text = typeof value === 'string' ? value : '';
      if (field.most !== undefined && text.length > field.most) {
        return `At most ${number.format(field.most)} characters, now ${number.format(text.length)}.`;
      }
      if (field.pattern && !new RegExp(field.pattern.source, 'u').test(text)) {
        return `Type ${field.pattern.words}.`;
      }
      return undefined;
    }
    default:
      return undefined;
  }
}

export function rangeText(field: Field & { readonly kind: 'number' }): string {
  const { from, to, decimals = 0 } = field;
  const kind = decimals ? 'a number' : 'a whole number';
  if (from !== undefined && to !== undefined) {
    return `${kind} from ${number.format(from)} to ${number.format(to)}`;
  }
  if (from !== undefined) return `${kind}, ${number.format(from)} or more`;
  if (to !== undefined) return `${kind}, ${number.format(to)} or less`;
  return kind;
}

/** What somebody has typed as a number, or the text itself while it is none. */
export function typedNumber(text: string): Value {
  const plain = text.trim().replaceAll(',', '');
  return plain !== '' && Number.isFinite(Number(plain)) ? Number(plain) : text;
}
