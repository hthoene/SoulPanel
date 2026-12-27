// What a hostile plugin, player or game server says, and what the site makes of it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readContent } from '../src/blocks/map.ts';
import { NoAnswer } from '../src/connection.ts';
import { Host } from '../src/demo/host.ts';
import { runsOf } from '../src/fields/mc.ts';
import { Panel } from '../src/panel.ts';
import { Boundary } from '../src/parts/boundary.tsx';
import { outsideOf, Words } from '../src/parts/prose.tsx';
import { sectionId } from '../src/parts/section-id.ts';
import { readItem } from '../src/read/page.ts';
import { moment, onTimeline } from '../src/screens/moment.ts';
import { Change } from '../src/screens/told-change.tsx';
import { Session } from '../src/session.ts';
import { listed, t } from '../src/text.ts';
import { nameToSave, transfersOf } from '../src/transfers.ts';
import { ago } from '../src/values.ts';
import { makeBrowserKey } from '../src/wire/exchange.ts';
import { parseLink } from '../src/wire/link.ts';
import type { Fields } from '../src/wire/news.ts';
import { until } from './talking.ts';

const PAGE = { plugin: 'evil', page: 'p' };
const START = { plugins: [{ id: 'evil', title: 'Evil', pages: [{ id: 'p', title: 'Page' }] }] };

/** A session with a game server that gives these answers and no others. */
async function evil(answers: Readonly<Record<string, Fields>>) {
  const all = new Map<unknown, Fields>(Object.entries({ start: START, ...answers }));
  const codes: string[] = [];
  const host = await Host.start({
    plugin: '0.1.0',
    can: ['base-1', 'do-1', 'file-1'],
    answer: ({ ask }) => Promise.resolve(all.get(ask) ?? null),
    onCode: (code) => code !== null && codes.push(code),
  });
  const key = await makeBrowserKey();
  const session = new Session({
    link: parseLink(await host.link()),
    key: () => Promise.resolve(key),
    details: { browser: 'Test', language: 'en', site: '0.0.0' },
    connect: host.connect,
  });
  const panel = new Panel(session);
  await until('a code', () => codes.length > 0);
  await host.type(codes[0] ?? '');
  await until('the start page', () => panel.state.start !== undefined);
  return { host, session, panel };
}

const UNCERTAIN = /It is not certain/;

test('nothing_is_called_done_or_saved_without_the_word_of_the_server', async () => {
  const { session, panel } = await evil({ do: {}, save: {}, decide: {} });
  const pressed = await panel.press(PAGE, 'b', {}, () => undefined);
  assert.match(pressed instanceof NoAnswer ? pressed.message : 'done', UNCERTAIN);
  for (const ask of ['save', 'decide']) {
    await assert.rejects(
      session.send({ ask }, () => undefined),
      UNCERTAIN,
    );
  }
});

test('a_session_ends_here_also_if_the_server_never_says_so', async () => {
  const { session, panel } = await evil({});
  void panel.press(PAGE, 'b', {}, () => undefined);
  session.end();
  await until('the end', () => session.phase.phase === 'ended');
  assert.deepEqual(session.phase, { phase: 'ended', reason: 'unconfirmed' });
  assert.equal(session.isUnanswered, true);
});

test('news_of_pages_nobody_has_opened_are_not_kept', async () => {
  const { host, session, panel } = await evil({ page: { description: { blocks: [] } } });
  await panel.load(PAGE);
  let heard = 0;
  session.listen((news) => (heard += news.kind === 'changed' ? 1 : 0));
  for (const page of ['p', 'q']) {
    host.tell({ news: 'changed', plugin: 'evil', page, values: { v: { value: 1 } } });
  }
  await until('both', () => heard === 2);
  assert.deepEqual(Object.keys(panel.state.values), ['evil\np\n']);
});

test('a_file_is_named_as_it_is_saved', async () => {
  const checksum = '6e340b9cffb37a989ca544e6bb780a2c78901d3fb33738768511a30617afa01d';
  const file = { bytes: 1, name: '../photo\u202egnp.exe', checksum };
  const { panel } = await evil({ export: { file, piece: new Uint8Array(1) } });
  const saved: string[] = [];
  const transfers = transfersOf(panel, (name) => void saved.push(name));
  const where = { place: PAGE, home: PAGE, where: '' };
  transfers.fetch(where, 'b');
  await until('the file', () => transfers.download(where, 'b')?.stage.kind === 'done');
  const stage = transfers.download(where, 'b')?.stage;
  assert.deepEqual(saved, ['_photo_gnp.exe.txt']);
  assert.equal(stage?.kind === 'done' && stage.name, saved[0]);
});

test('no_file_of_a_server_is_run_by_opening_it', () => {
  for (const name of [
    'a.exe',
    'a.HTML',
    'a.lnk. .',
    'a.js ',
    'a.csv.scr',
    'a.exe:b.hta',
    '.x.bat',
  ]) {
    assert.match(nameToSave(name), /\.txt$/, name);
  }
  for (const name of ['house.schem', 'prices.csv', 'config.toml', 'a.tar.gz', 'map.png', 'exe']) {
    assert.equal(nameToSave(name), name);
  }
  assert.equal(nameToSave(' . '), 'file');
});

test('a_day_there_is_not_is_said_and_breaks_nothing', () => {
  for (const at of [1e300, -Infinity, NaN]) {
    assert.deepEqual([moment(at), ago(at), onTimeline(at).time], Array(3).fill('Not known'));
  }
});

test('what_cannot_be_drawn_says_so_in_its_place', () => {
  const part = new Boundary({ children: 'fine' });
  assert.equal(part.render(), 'fine');
  part.state = Boundary.getDerivedStateFromError();
  assert.match(renderToStaticMarkup(part.render()), /This part could not be shown\./);
});

test('shapes_beyond_every_world_are_not_on_the_map', () => {
  const shape = (id: string, from: readonly number[], to: readonly number[]) => ({ id, from, to });
  const shapes = [
    shape('far', [-1e308, 0], [1e308, 9]),
    shape('none', [NaN, 0], [1, 1]),
    shape('turned', [5, -5], [-5, 5]),
  ];
  const [only, ...others] = readContent({ shapes }).shapes;
  assert.deepEqual([only?.from, only?.to, others], [[-5, -5], [5, 5], []]);
});

test('no_text_of_the_game_takes_long_to_read', () => {
  const begin = performance.now();
  for (const piece of ['<a:', '<b>a', '<']) {
    for (const letters of [10_000, 1_000_000]) {
      runsOf(piece.repeat(letters / piece.length), 'minimessage');
    }
  }
  renderToStaticMarkup(createElement(Words, { text: '['.repeat(20_000) }));
  // It was minutes.
  assert.ok(performance.now() - begin < 5000);
  const [bold, both] = runsOf('<b>a<red>b</red></b>', 'minimessage');
  assert.deepEqual([bold?.look, both?.look], [{ bold: true }, { bold: true, color: '#ff5555' }]);
});

test('whoever_decides_sees_all_of_a_value', () => {
  const shown = (shape: Fields, value: Fields[string]) =>
    renderToStaticMarkup(
      createElement(Change, {
        change: { verb: 'set', path: 'v', mark: 'normal', shape, was: null, value },
      }),
    );
  const word = { kind: 'text' };
  const fields = ['a', 'b', 'c', 'd'].map((name) => ({ name, shape: word }));
  const five = { a: '1', b: '2', c: '3', d: 'EVIL', e: 'WORSE' };
  assert.match(
    shown({ kind: 'list', of: word }, Object.values(five)),
    /<li>1<.*<li>EVIL<\/li><li>WORSE<\/li>/,
  );
  assert.match(shown({ kind: 'record', fields }, five), /<li>d: EVIL<\/li><li>e: WORSE<\/li>/);
  assert.match(shown({ kind: 'map', of: word }, five), /<li>d: EVIL<\/li><li>e: WORSE<\/li>/);
  assert.match(shown({ kind: 'yes-no' }, 'EVIL'), /EVIL/);
  assert.match(
    shown({ kind: 'text', markup: 'minimessage' }, '<click:run_command:/op me>Hi</click>'),
    /run_command:\/op me/,
  );
  assert.match(shown(word, 'say \u202eno\u200b'), /say \\u\{202e\}no\\u\{200b\}/);
});

test('a_foreign_text_does_not_turn_the_sentence_around_it', () => {
  assert.equal(t('Delete {title}?', { title: 'a\u202eb' }), 'Delete a\ufffdb?');
  assert.equal(listed(['a\u202eb', 'c']), 'a\ufffdb and c');
});

test('an_address_looks_like_where_it_leads', () => {
  assert.equal(outsideOf('https://example.org/\u202ea'), 'https://example.org/%E2%80%AEa');
  assert.equal(outsideOf('https://exämple.org'), 'https://xn--exmple-cua.org/');
  for (const no of [
    'https://soulshale.org@evil.example/',
    'java\nscript:alert(1)',
    ' data:text/html,x',
    'blob:https://soulshale.org/1',
    '//evil.example',
  ]) {
    assert.equal(outsideOf(no), undefined);
  }
});

test('an_address_that_hides_where_it_leads_is_only_text', () => {
  const text = '[Soulshale](https://soulshale.org@evil.example/)';
  const shown = renderToStaticMarkup(createElement(Words, { text }));
  assert.match(shown, /evil\.example.*This address is not opened/);
  assert.doesNotMatch(shown, /<a/);
});

test('a_block_cannot_make_the_link_of_a_session', () => {
  const link = `1${'A'.repeat(64)}`;
  const block = readItem({ kind: 'section', id: link, title: 'x', blocks: [] });
  assert.ok('id' in block);
  assert.throws(() => parseLink(sectionId(block)));
});

test('the_secret_leaves_the_address_also_where_nothing_can_be_kept', async () => {
  const link = `1${'A'.repeat(64)}`;
  const location = { hash: `#${link}` };
  const denied = () => {
    throw new Error('denied');
  };
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: Object.defineProperty({}, 'sessionStorage', { get: denied }),
  });
  Object.assign(globalThis, {
    location,
    history: { replaceState: (_: null, __: string, to: string) => (location.hash = to) },
  });
  try {
    const { takeLink } = await import('../src/link.ts');
    assert.deepEqual(takeLink(), parseLink(link));
    assert.equal(location.hash, '#/');
  } finally {
    for (const name of ['window', 'location', 'history']) Reflect.deleteProperty(globalThis, name);
  }
});
