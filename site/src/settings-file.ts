import type { Draft } from './drafts.ts';
import { make } from './fields/objects.ts';
import type { Panel } from './panel.ts';
import { NOT_THERE, type Place, type Stamped, type Value, isField } from './protocol.ts';
import { namesIn, readPlace } from './read/answers.ts';
import { at, given, map, text } from './read/parts.ts';
import { readItem } from './read/page.ts';
import { keyOf } from './values.ts';
import type { Fields } from './wire/news.ts';

/** Of one object, or of a page without any, in a single save. */
export const MOST_PLACES = 100;

export const placesIn = (changes: readonly Fields[]): number =>
  new Set(changes.map((change) => keyOf(readPlace(change)))).size;

/** The plugin a file of settings says it is of. The server looks at all of it. */
export function pluginOf(sheet: string): string | undefined {
  try {
    const { plugin }: { plugin?: unknown } = JSON.parse(sheet) as object;
    return typeof plugin === 'string' ? plugin : undefined;
  } catch {
    return undefined;
  }
}

/** Puts changes the server has found in a file among those nobody has saved yet. */
export function takeOver(panel: Panel, changes: readonly Fields[], said: string): void {
  const drafts = new Map<string, Draft>();
  const homes = new Map<string, Place>();
  for (const change of changes) {
    const place = readPlace(change);
    const home = { plugin: place.plugin, page: place.page };
    homes.set(keyOf(home), home);
    const common = { place, home, where: place.object ?? panel.titleOf(place) };
    const names = map(change, 'names');
    if (text(change, 'verb') === 'make') {
      const value = map(change, 'value') ?? {};
      const draft = { ...common, field: make, was: null, version: NOT_THERE, value };
      drafts.set(keyOf(place, make.path), draft);
      continue;
    }
    // Once its page is there, the field is as the plugin describes it.
    const field = readItem({ kind: 'field', ...change });
    if (!isField(field)) continue;
    const was: Value = at(change, 'now') ?? null;
    const version = text(change, 'version') ?? NOT_THERE;
    if (place.object !== undefined) {
      const known: Stamped = { value: was, version, ...given({ names: names && namesIn(names) }) };
      const cells = new Map([[field.path, known]]);
      panel.takeRows(home, [{ id: place.object, title: place.object, cells }]);
    }
    drafts.set(keyOf(place, field.path), {
      ...common,
      field,
      was,
      version,
      value: at(change, 'value') ?? null,
      ...given({ names: names && namesIn(names) }),
    });
  }
  panel.putIn(drafts, said);
  for (const home of homes.values()) void panel.load(home);
}
