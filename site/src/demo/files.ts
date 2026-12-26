import type { Value } from '../protocol.ts';
import { at, flag, given, number, text } from '../read/parts.ts';
import { textOf } from '../values.ts';
import { type Bytes, join, sha256, utf8 } from '../wire/bytes.ts';
import type { Fields } from '../wire/news.ts';

/** Lists of stalls into the made-up shop and out of it, with the steps and refusals of the real one. */

export const PIECE = 16 << 10;
const MOST = 2 << 20;
/** From this rent on a list counts as power, to try out what is asked in the game. */
const DEAR = 1000;
const BLOCK = 'bring';

export const fileBlocks = (missing?: string): Fields => ({
  kind: 'section',
  id: 'lists',
  title: 'Stalls as a list',
  help: 'To change many at once, in a program for tables.',
  blocks: [
    given({
      kind: 'export',
      id: 'take',
      title: 'Export stalls',
      help: 'All stalls with their street and rent.',
      mark: 'normal',
      missing: missing && 'soulpanel.export.shop.stalls.take',
    }),
    given({
      kind: 'import',
      id: BLOCK,
      title: 'Import stalls',
      help: 'Lines of name,street,rent. Stalls that are not in it stay.',
      mark: 'careful',
      kinds: ['csv'],
      most: MOST,
      several: true,
      missing: missing && 'soulpanel.import.shop.stalls.bring',
    }),
  ],
});

export type Line = { readonly name: string; readonly street: string; readonly rent: number };

type Around = {
  readonly lines: () => readonly Line[];
  readonly put: (lines: readonly Line[]) => void;
  /** Asks in the game. */
  readonly agree: (id: string, question: string) => Promise<boolean>;
};

type Coming = {
  readonly id: string;
  readonly name: string;
  readonly bytes: number;
  readonly place: Fields;
  content: Bytes;
  used: number;
  lines?: readonly Line[];
  /** Asked once, so that the page has to wait for it. */
  isRead?: boolean;
};

const refuse = (refused: string, reason: string, more: Fields = {}): Fields => ({
  refused,
  text: reason,
  ...more,
});
const GONE = refuse('not-found', 'This file is not on its way any more. Begin again.');

export class DemoFiles {
  readonly #around: Around;
  #coming: Coming | undefined;
  #going: { readonly id: string; readonly content: Bytes; readonly sum: string } | undefined;

  constructor(around: Around) {
    this.#around = around;
  }

  async bring(question: Fields): Promise<Fields> {
    const id = text(question, 'id') ?? '';
    if (flag(question, 'cancel')) {
      if (this.#coming?.id === id) this.#coming = undefined;
      return {};
    }
    const name = text(question, 'name');
    if (name !== undefined) return this.#begin(id, name, question);
    const coming = this.#coming;
    if (coming?.id !== id) return GONE;
    coming.used = Date.now();
    const checksum = text(question, 'checksum');
    if (checksum !== undefined) return this.#read(coming, checksum);
    const piece = at(question, 'piece');
    if (piece instanceof Uint8Array && number(question, 'at') === coming.content.length) {
      coming.content = join(coming.content, piece);
    }
    return { at: coming.content.length };
  }

  #begin(id: string, name: string, question: Fields): Fields {
    const { plugin = null, page = null, block = null } = question;
    const bytes = number(question, 'bytes') ?? 0;
    if (!name.toLowerCase().endsWith('.csv') || !bytes || bytes > MOST) {
      return refuse('invalid', 'This file is not taken.');
    }
    const before = this.#coming;
    if (before && before.id !== id && Date.now() - before.used < 600_000) {
      const { id: other, name: called, bytes: size, content, place } = before;
      const running = { ...place, id: other, name: called, bytes: size, at: content.length };
      return refuse('busy', 'Another file is on its way in this session.', { running });
    }
    if (before?.id !== id) {
      const place = { plugin, page, block };
      this.#coming = { id, name, bytes, place, content: new Uint8Array(), used: Date.now() };
    }
    return { at: this.#coming?.content.length ?? 0 };
  }

  async #read(coming: Coming, checksum: string): Promise<Fields> {
    const { content, bytes } = coming;
    if (content.length < bytes) return { at: content.length };
    if (hex(await sha256(content)) !== checksum) {
      return this.#end(refuse('invalid', 'The file did not arrive as it was sent.'));
    }
    if (!coming.isRead) {
      coming.isRead = true;
      return { at: bytes };
    }
    const lines = readLines(new TextDecoder().decode(content));
    if (typeof lines === 'string') return this.#end(refuse('invalid', lines));
    coming.lines = lines;
    const now = new Map(this.#around.lines().map((line) => [line.name, line]));
    const fresh = lines.filter(({ name }) => !now.has(name));
    const changed = lines.filter(({ name, street, rent }) => {
      const line = now.get(name);
      return line && (line.street !== street || line.rent !== rent);
    });
    const dear = dearOf(lines);
    return {
      at: bytes,
      preview: {
        text: `${lines.length} stalls: ${fresh.length} new, ${changed.length} change`,
        mark: dear.length ? 'power' : 'careful',
        blocks: [
          ...(dear.length
            ? [
                {
                  kind: 'notice',
                  id: 'dear',
                  title: 'Very expensive',
                  text: dear.map(({ name }) => name).join(', '),
                  tone: 'warning',
                },
              ]
            : []),
          ...(changed.length
            ? [
                {
                  kind: 'preview',
                  id: 'rents',
                  title: 'What changes',
                  was: changed.slice(0, 20).map((line) => written(now.get(line.name) ?? line)),
                  now: changed.slice(0, 20).map(written),
                },
              ].map((one) => ({ ...one, was: one.was.join('\n'), now: one.now.join('\n') }))
            : []),
        ],
      },
    };
  }

  #end(answer: Fields): Fields {
    this.#coming = undefined;
    return answer;
  }

  /** The yes to a preview. `null`: this is about no file. */
  async press(id: string, question: Fields): Promise<Fields | null> {
    const file = text(question, 'file');
    if (file === undefined) return null;
    const coming = this.#coming;
    if (coming?.id !== file) return GONE;
    const { lines, name } = coming;
    if (!lines) return refuse('invalid', 'Look first at what the file would do.');
    if (dearOf(lines).length) {
      const asked = `Shop · Import stalls: ${name}, ${lines.length} stalls`;
      if (!(await this.#around.agree(id, asked))) {
        return refuse('refused', 'You refused it in the game.');
      }
    }
    this.#around.put(lines);
    return this.#end({ done: { text: `${lines.length} stalls are there.` } });
  }

  async take(question: Fields): Promise<Fields> {
    const id = text(question, 'id') ?? '';
    if (flag(question, 'cancel')) {
      if (this.#going?.id === id) this.#going = undefined;
      return {};
    }
    if (text(question, 'block') !== undefined) {
      const all = ['name,street,rent', ...this.#around.lines().map(written)];
      const content = utf8(`${all.join('\n')}\n`);
      this.#going = { id, content, sum: hex(await sha256(content)) };
      return {};
    }
    const going = this.#going;
    if (going?.id !== id) return GONE;
    const here = number(question, 'at') ?? 0;
    const { content, sum } = going;
    return {
      file: { name: 'stalls.csv', bytes: content.length, checksum: sum },
      // Small ones, so that there is something to see.
      piece: content.slice(here, here + Math.max(200, Math.ceil(content.length / 12))),
    };
  }
}

const dearOf = (lines: readonly Line[]) => lines.filter(({ rent }) => rent >= DEAR);

const written = ({ name, street, rent }: Line) => [name, street, rent].join(',');

const STREETS = ['food', 'tools', 'blocks', 'rare', 'seasonal'];

function readLines(content: string): readonly Line[] | string {
  const lines: Line[] = [];
  for (const [index, line] of content.split(/\r?\n/).entries()) {
    if (!line.trim() || (!index && line === 'name,street,rent')) continue;
    const [name = '', street = '', rent = ''] = line.split(',');
    if (!name) return `Line ${index + 1}: the stall has no name.`;
    if (!STREETS.includes(street)) return `Line ${index + 1}: there is no street “${street}”.`;
    if (!/^\d+(\.\d+)?$/.test(rent)) return `Line ${index + 1}: the rent is no number.`;
    lines.push({ name, street, rent: Number(rent) });
  }
  return lines.length ? lines : 'There are no stalls in it.';
}

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

// ---- All settings as a text

/** A setting there is, as the made-up server knows it. */
export type Known = {
  readonly path: string;
  readonly title: string;
  readonly field: Fields;
  readonly value: Value;
  readonly version: string;
  readonly isSecret: boolean;
};

const SECRET = 'A secret is in no file. Type it by hand on the other server.';

export function sheetOf(plugin: string, all: readonly Known[]): Fields {
  const place = { plugin, page: 'settings' };
  const open = all.filter(({ isSecret }) => !isSecret);
  const values = Object.fromEntries(open.map(({ path, value }) => [path, value]));
  const sheet = { soulpanel: 1, plugin, version: '1.0', pages: { settings: { values } } };
  return {
    name: `${plugin}-settings.json`,
    text: `${JSON.stringify(sheet, null, 2)}\n`,
    left: all
      .filter(({ isSecret, value }) => isSecret && value !== null)
      .map(({ path, title }) => ({ ...place, path, title, text: SECRET })),
  };
}

export function compared(
  plugin: string,
  where: string,
  all: readonly Known[],
  sheet: string,
): Fields {
  let read: { plugin?: string; pages?: { settings?: { values?: Record<string, Value> } } };
  try {
    read = JSON.parse(sheet) as typeof read;
  } catch {
    return refuse('invalid', 'This is no file of settings from SoulPanel.');
  }
  if (read.plugin !== plugin) {
    return refuse('invalid', `These are settings of ${read.plugin ?? 'nobody'}, not of ${plugin}.`);
  }
  const place = { plugin, page: 'settings' };
  const changes: Fields[] = [];
  const left: Fields[] = [];
  let same = 0;
  for (const [path, value] of Object.entries(read.pages?.settings?.values ?? {})) {
    const known = all.find((one) => one.path === path);
    if (!known || known.isSecret) {
      const why = known ? 'A secret is typed by hand.' : 'There is no such value here.';
      left.push({ ...place, path, title: known?.title ?? path, text: why });
      continue;
    }
    if (textOf(known.value) === textOf(value)) {
      same++;
      continue;
    }
    const { title, field, version, value: now } = known;
    const { mark = 'normal', shape = null, proposes } = field;
    const verb = value === null ? 'unset' : 'set';
    const parts = {
      path,
      title,
      where,
      verb,
      mark,
      version,
      shape,
      proposes,
      index: changes.length,
    };
    changes.push({ ...place, ...given(parts), now, ...(value !== null && { value }) });
  }
  return { changes, left, same };
}
