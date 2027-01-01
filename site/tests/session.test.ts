// The site and a game server through a whole session, with everything sealed between them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readDrafts, readForms, writeDrafts } from '../src/drafts.ts';
import { readHits, readStart } from '../src/read/answers.ts';
import { maps } from '../src/read/parts.ts';
import { takeOver } from '../src/settings-file.ts';
import { ENGLISH, speak } from '../src/text.ts';
import { transfersOf } from '../src/transfers.ts';
import { fieldsOf } from '../src/panel.ts';
import { keyOf, same } from '../src/values.ts';
import { talking, until } from './talking.ts';

const settings = { plugin: 'souledit', page: 'settings' };
const spawn = { plugin: 'soulguard', page: 'regions', object: 'world/spawn' };
const items = { plugin: 'shop', page: 'items' };

const CHANGED = 'Somebody else has changed the same value.';

test('what_is_found_and_what_waits_for_a_restart_say_where_they_are', () => {
  // As in docs/messages.md, word for word.
  const place = { plugin: 'shop', page: 'settings' };
  const [hit] = readHits({ hits: [{ place, title: 'Price', group: 'Shop', path: 'price' }] });
  assert.deepEqual(hit?.place, place);
  const [waits] = readStart({ waiting: [{ place, path: 'port', text: 'Port' }] }).waiting;
  assert.deepEqual(waits?.place, place);
});

test('a_change_is_saved_and_shown_as_the_server_has_it', async () => {
  const { panel, type, state } = await talking();
  await panel.load(settings);
  type(settings, 'history.steps', 250);
  await panel.save();
  assert.deepEqual(state().outcome?.saved, ['SoulEdit']);
  assert.equal(state().drafts.size, 0);
  assert.equal(panel.valueOf(settings, 'history.steps'), 250);
});

test('a_value_that_was_not_there_is_set_after_a_yes_in_the_game', async () => {
  const { panel, server, type, state } = await talking();
  await panel.load(spawn);
  type(spawn, 'console-command-on-entry', 'give %player% bread');
  const saved = panel.save();
  await until('the question in the game', () => server.asked !== undefined);
  await until('the site says so', () => state().saving?.step === 'asked');
  server.answer(true);
  await saved;
  assert.equal(panel.valueOf(spawn, 'console-command-on-entry'), 'give %player% bread');
});

test('a_form_that_was_closed_still_names_who_was_chosen', () => {
  const [values, names] = [{ owner: 'bf0eed7b' }, new Map([['bf0eed7b', 'Tom']])];
  const unadded = { limits: { '': 'Baker' } };
  const hidden = { code: 'secret' };
  const kept = writeDrafts(new Map(), {
    give: { values, hidden, names, unadded: { ...unadded, code: { '': 'typed' } } },
  });
  assert.deepEqual(readForms(kept ?? {}), { give: { values, hidden: {}, names, unadded } });
});

test('nothing_typed_is_lost_when_somebody_else_is_faster', async () => {
  const { panel, server, type, state } = await talking();
  await panel.load(spawn);
  type(spawn, 'greeting', 'Mine');
  server.changeFromOutside(spawn, { greeting: 'Theirs' }, 'Steve');
  await until('the conflict', () => panel.entries()[0]?.issue === 'conflict');
  const [entry] = panel.entries();
  assert.deepEqual([entry?.theirs?.value, panel.valueOf(spawn, 'greeting')], ['Theirs', 'Mine']);
  await panel.save();
  assert.equal(state().outcome?.problems.length, 1);
  assert.equal(state().drafts.size, 1);
  panel.keepMine(entry?.key ?? '');
  await panel.save();
  assert.deepEqual([state().drafts.size, panel.valueOf(spawn, 'greeting')], [0, 'Mine']);
});

test('the_value_somebody_has_seen_is_no_conflict_with_another_version', async () => {
  const { panel, type, state } = await talking();
  await panel.load(spawn);
  const seen = panel.valueOf(spawn, 'priority');
  type(spawn, 'priority', 77);
  // Such as after the file was edited by hand and read again.
  const cells = new Map([['priority', { value: seen, version: 'another' }]]);
  panel.takeRows({ plugin: 'soulguard', page: 'regions' }, [
    { id: 'world/spawn', title: 'spawn', cells },
  ]);
  const [entry] = panel.entries();
  assert.deepEqual([entry?.issue, entry?.draft.version], [undefined, 'another']);
  await panel.load(spawn);
  await panel.save();
  assert.deepEqual([state().drafts.size, panel.valueOf(spawn, 'priority')], [0, 77]);
});

test('what_is_typed_until_it_is_called_saved_is_not_lost', async () => {
  const { panel, session, type, state } = await talking();
  await panel.load(settings);
  const before = panel.valueOf(settings, 'history.steps');
  const states = new Set<boolean>();
  const page = session.page.bind(session);
  // The answer to the save is there, and the page is asked for the values.
  session.page = async (place) => {
    const answer = await page(place);
    type(settings, 'history.steps', 252);
    states.add(state().saving !== undefined);
    return answer;
  };
  type(settings, 'history.steps', 250);
  const saved = panel.save();
  type(settings, 'history.steps', 251);
  await saved;
  assert.deepEqual([...states], [true]);
  const [entry] = panel.entries();
  assert.deepEqual([entry?.draft.value, entry?.draft.was, entry?.issue], [252, 250, undefined]);
  session.page = page;
  await panel.save();
  assert.deepEqual([state().drafts.size, panel.valueOf(settings, 'history.steps')], [0, 252]);

  // Going back while it is on its way is a change of what is saved by then.
  type(settings, 'history.steps', before);
  const again = panel.save();
  type(settings, 'history.steps', 252);
  await again;
  assert.equal(panel.valueOf(settings, 'history.steps'), 252);
  assert.equal(state().drafts.size, 1);
});

test('a_save_that_cannot_go_out_says_so', async () => {
  const { panel, type, state } = await talking();
  await panel.load(settings);
  type(settings, 'history.steps', 250);
  const making = panel.create({ plugin: 'shop', page: 'stalls' }, 'Bakery', {});
  await panel.save();
  assert.equal(state().outcome?.problems.length, 1);
  assert.equal(state().drafts.size, 1);
  await making;
});

test('a_refused_value_stays_with_its_reason', async () => {
  const { panel, type } = await talking();
  await panel.load(settings);
  type(settings, 'wand.item', 'minecraft:wooden_ax');
  await panel.save();
  const [entry] = panel.entries();
  assert.equal(entry?.issue, 'refused');
  assert.match(entry.text ?? '', /no item/);
  assert.equal(panel.valueOf(settings, 'wand.item'), 'minecraft:wooden_ax');
});

test('typing_goes_on_while_the_server_restarts', async () => {
  const { panel, server, type, state } = await talking();
  await panel.load(settings);
  type(settings, 'history.steps', 250);
  let wasOffline = false;
  panel.subscribe(() => (wasOffline ||= !state().online));
  server.host.restart();
  type(settings, 'history.steps', 251);
  await until('no connection', () => wasOffline);
  await until('the connection', () => state().online);
  await panel.save();
  assert.equal(panel.valueOf(settings, 'history.steps'), 251);
  assert.equal(state().drafts.size, 0);
});

test('moved_new_and_removed_objects_go_out_together', async () => {
  const { panel, state } = await talking();
  await panel.load(items);
  const home = state().pages;
  assert.equal(Object.values(home)[0]?.state, 'ready');
  const order = panel.valueOf(items, 'order') as Record<string, string[]>;
  const [first = '', second = '', ...rest] = order.ores ?? [];
  const page = Object.values(home)[0];
  assert.ok(page?.state === 'ready');
  const block = page.answer.page.items.find(({ kind }) => kind === 'ordered-table');
  const field = (block as unknown as { order: Parameters<typeof panel.change>[0]['field'] }).order;
  panel.change({
    place: items,
    home: items,
    where: 'Items',
    field,
    value: { ...order, ores: [second, first, ...rest] },
  });
  await panel.save();
  assert.equal(state().drafts.size, 0);
  const now = panel.valueOf(items, 'order') as Record<string, string[]>;
  assert.deepEqual(now.ores?.slice(0, 2), [second, first]);
});

test('a_value_is_taken_away_and_stays_away', async () => {
  const { panel, server, type, state } = await talking();
  await panel.load(spawn);
  type(spawn, 'greeting', null);
  await panel.save();
  assert.deepEqual([state().drafts.size, panel.valueOf(spawn, 'greeting')], [0, null]);
  await panel.load(spawn);
  assert.equal(panel.valueOf(spawn, 'greeting'), null);
  await panel.load(settings);
  type(settings, 'history.steps', null);
  assert.equal(panel.entries()[0]?.issue, 'mistake');
  assert.equal(server.isOver, false);
});

test('a_list_does_not_replace_the_values_of_its_objects', async () => {
  const { panel, type } = await talking();
  await panel.load(spawn);
  type(spawn, 'owners', ['group:admin']);
  type(spawn, 'priority', 11);
  await panel.load({ plugin: 'soulguard', page: 'regions' });
  assert.deepEqual(
    panel.entries().map(({ issue, now }) => [issue, now]),
    [
      [undefined, 'take away Alex'],
      [undefined, '11'],
    ],
  );
});

test('an_object_is_removed_only_as_it_was_seen', async () => {
  const { panel } = await talking();
  const other = { ...spawn, object: 'world/arena' };
  await panel.load(other);
  assert.equal((await panel.remove(other)).problem, undefined);
  // Nobody has looked at this one.
  assert.equal((await panel.remove({ ...spawn, object: 'world/shops' })).problem, CHANGED);
});

test('an_ended_session_keeps_what_was_typed', async () => {
  const { panel, server, type, state } = await talking();
  await panel.load(settings);
  type(settings, 'history.steps', 250);
  await server.end('game');
  await until('the end', () => state().phase.phase === 'ended');
  assert.equal(panel.entries().length, 1);
});

test('what_is_not_on_the_disk_yet_is_not_called_saved', async () => {
  const { panel, server, type, state } = await talking();
  await panel.load(settings);
  type(settings, 'history.steps', 250);
  server.setNextSave('disk-full');
  await panel.save();
  assert.deepEqual(state().outcome?.saved, []);
  assert.match(state().outcome?.waiting[0]?.title ?? '', /not on the disk yet/);
  await panel.load(spawn);
  server.setNextSave('disk-full');
  assert.equal((await panel.remove(spawn)).problem, undefined);
  assert.match(state().outcome?.waiting[0]?.title ?? '', /SoulGuard.*not on the disk yet/);
  await server.host.end('stopping');
  await until('the end', () => panel.connection.phase.phase === 'ended');
  assert.equal(state().outcome?.waiting.length, 1);
});

test('what_is_only_proposed_waits_and_leaves_the_value_alone', async () => {
  const { server, panel, state, type } = await talking((made) => made.on.add('propose'));
  await panel.load(settings);
  type(settings, 'history.steps', 7);
  await panel.save('It is enough');
  assert.equal(state().drafts.size, 0);
  assert.equal(state().outcome?.proposed, 1);
  assert.equal(state().outcome?.problems.length, 0);
  assert.notEqual(panel.valueOf(settings, 'history.steps'), 7);

  // Somebody who may do so agrees.
  server.set('propose', false);
  const [mine] = maps(await panel.connection.ask({ ask: 'proposals' }), 'proposals');
  const decided = await panel.connection.send(
    { ask: 'decide', proposal: mine?.id ?? null, yes: [{ index: 0, version: 'none' }], no: [] },
    () => undefined,
  );
  assert.equal(decided.results[0]?.result, 'conflict');
  const shown = await panel.connection.ask({ ask: 'proposal', proposal: mine?.id ?? null });
  const version = maps(shown, 'changes')[0]?.version ?? null;
  const again = await panel.connection.send(
    { ask: 'decide', proposal: mine?.id ?? null, yes: [{ index: 0, version }], no: [] },
    () => undefined,
  );
  assert.equal(again.results[0]?.result, 'saved');
  await until('the agreed value', () => panel.valueOf(settings, 'history.steps') === 7);
});

const stalls = { plugin: 'shop', page: 'stalls' };
const listed = { place: stalls, home: stalls, where: 'here' };

/** Enough lines for several pieces, all of stalls that are not there yet. */
const manyStalls = (rent: number) =>
  Array.from({ length: 2000 }, (_, index) => `Stall ${index},food,${rent}`).join('\n');

test('a_file_goes_on_after_a_lost_connection_and_changes_nothing_before_the_yes', async () => {
  const { panel, server, state } = await talking();
  const transfers = transfersOf(panel, () => undefined);
  const up = () => transfers.uploads(keyOf(stalls, 'bring'))[0];
  const query = { search: '', where: {}, sort: [], page: 1, size: 10 };
  const count = async () =>
    (await panel.connection.list(stalls, 'stalls', query, new AbortController().signal)).total;
  const seen: number[] = [];
  let wasLost = false;
  transfers.subscribe(() => {
    const now = up();
    if (now?.stage.kind !== 'sending') return;
    if (now.stage.at && seen.at(-1) === 0) server.host.restart();
    if (now.stage.at !== seen.at(-1)) seen.push(now.stage.at);
  });
  panel.subscribe(() => (wasLost ||= !state().online));
  const before = await count();
  transfers.add(listed, 'bring', [new File([manyStalls(12)], 'stalls.csv')]);
  await until('the preview', () => up()?.stage.kind === 'ready');
  assert.ok(wasLost);
  assert.deepEqual(
    seen,
    [...seen].sort((a, b) => a - b),
  );
  assert.equal(await count(), before);
  transfers.decide(up()?.key ?? '', true);
  await until('the end', () => up()?.stage.kind === 'done');
  assert.equal(await count(), (before ?? 0) + 2000);
  assert.equal(state().online, true);
});

test('a_no_in_the_game_leaves_the_file_to_be_agreed_to_again', async () => {
  const { panel, server } = await talking();
  const transfers = transfersOf(panel, () => undefined);
  const up = () => transfers.uploads(keyOf(stalls, 'bring'))[0];
  transfers.add(listed, 'bring', [new File(['Gold,rare,5000'], 'stalls.csv')]);
  for (const yes of [false, true]) {
    await until('the preview', () => up()?.stage.kind === 'ready');
    transfers.decide(up()?.key ?? '', true);
    await until('the question in the game', () => server.asked !== undefined);
    server.answer(yes);
    await until('the answer', () => up()?.stage.kind !== 'confirming');
  }
  assert.equal(up()?.stage.kind, 'done');
});

test('a_file_is_saved_only_whole', async () => {
  const { panel } = await talking();
  const saved: string[] = [];
  let content = new Blob();
  const transfers = transfersOf(panel, (name, file) => {
    saved.push(name);
    content = file;
  });
  transfers.fetch(listed, 'take');
  transfers.drop(listed, 'take');
  transfers.fetch(listed, 'take');
  await until('the end', () => transfers.download(listed, 'take')?.stage.kind === 'done');
  assert.deepEqual(saved, ['stalls.csv']);
  assert.match(await content.text(), /^name,street,rent\n[^]*\n$/);
});

test('settings_from_a_file_wait_in_the_bar_until_they_are_saved', async () => {
  const from = await talking();
  await from.panel.load(settings);
  from.type(settings, 'history.steps', 250);
  await from.panel.save();
  const { plugin } = settings;
  const { text: sheet = '' } = await from.panel.connection.ask({ ask: 'settings', plugin });
  const { panel, state } = await talking();
  const answer = await panel.connection.ask({ ask: 'settings', plugin, text: sheet });
  takeOver(panel, maps(answer, 'changes'), 'Taken over');
  await until('the page', () => state().pages[keyOf(settings)]?.state === 'ready');
  assert.deepEqual([state().drafts.size, panel.valueOf(settings, 'history.steps')], [1, 250]);
  await panel.save();
  assert.deepEqual([state().drafts.size, state().outcome?.problems], [0, []]);
});

test('a_button_for_several_says_of_each_what_became_of_it', async () => {
  const { panel, session, server } = await talking();
  const place = { plugin: 'shop', page: 'stalls' };
  await panel.load(place);
  const query = { search: '', where: {}, sort: [], page: 1, size: 25 };
  const { rows } = await session.list(place, 'stalls', query, new AbortController().signal);
  const seen = (id: string) => rows.find((row) => row.id === id)?.version ?? '';
  const objects = ['smithy', 'quarry', 'bakery', 'nobody'].map((object) => ({
    object,
    version: seen(object),
  }));
  server.changeFromOutside({ ...place, object: 'quarry' }, { rent: 99 }, 'Steve');
  const done = await panel.press(place, 'collect', { objects }, () => undefined);
  assert.ok(!(done instanceof Error) && done.kind === 'done');
  assert.deepEqual(
    done.each.map(({ object, refused }) => [object, refused]),
    [
      ['smithy', undefined],
      ['quarry', 'conflict'],
      ['bakery', 'nobody'],
      ['nobody', 'not-found'],
    ],
  );
});

test('what_follows_from_something_typed_is_asked_for_once_and_never_older', async () => {
  const { panel, session, type, state } = await talking();
  const place = { plugin: 'shop', page: 'settings' };
  await panel.load(place);
  const read = session.read.bind(session);
  const asked: unknown[] = [];
  let holds: (() => void) | undefined;
  session.read = async (at, paths, others) => {
    asked.push(others);
    const answer = await read(at, paths, others);
    // The first answer comes after the second one.
    if (asked.length === 1) await new Promise<void>((done) => (holds = done));
    return answer;
  };
  const leave = panel.following.watch(place, 'dozen', ['egg']);
  const dozen = () => state().followed[keyOf(place, 'dozen')];
  type(place, 'egg', 1);
  type(place, 'egg', 12);
  await until('the first question', () => holds !== undefined);
  type(place, 'egg', 20);
  await until('the second answer', () => dozen()?.now?.value === 240);
  holds?.();
  await new Promise((done) => setTimeout(done, 20));
  assert.deepEqual([dozen()?.now?.value, asked], [240, [{ egg: 12 }, { egg: 20 }]]);
  // Nothing of it is taken for what the server has.
  assert.equal(panel.valueOf(place, 'dozen'), 120);

  type(place, 'egg', 5000);
  await until('the mistake', () => dozen()?.problem !== undefined);
  assert.deepEqual([dozen()?.now, asked.length], [undefined, 2]);
  type(place, 'egg', 10);
  assert.equal(dozen(), undefined);
  leave();
});

test('a_page_whose_plugin_was_late_comes_by_itself_and_keeps_what_was_typed', async () => {
  const { server, panel, type, state } = await talking();
  const shop = { plugin: 'shop', page: 'settings' };
  const leave = panel.visit(shop);
  await until('the page', () => state().pages[keyOf(shop)]?.state === 'ready');
  type(shop, 'egg', 21);
  server.on.add('silent');
  await panel.load(shop);
  const page = state().pages[keyOf(shop)];
  assert.ok(page?.state === 'ready' && page.stale);
  server.on.delete('silent');
  await until('the page again', () => {
    const now = state().pages[keyOf(shop)];
    return now?.state === 'ready' && !now.stale;
  });
  assert.equal(panel.valueOf(shop, 'egg'), 21);
  leave();
});

test('another_language_asks_for_the_pages_anew_and_loses_nothing_typed', async () => {
  const { panel, server, type, state, wish } = await talking();
  await panel.load(settings);
  type(settings, 'history.steps', 250);
  const before = state().start;
  wish('de');
  speak({ locale: 'de', texts: {} });
  try {
    await until('the start in the other language', () => state().start !== before);
  } finally {
    speak(ENGLISH);
  }
  assert.deepEqual(server.languages, ['de']);
  assert.equal(panel.valueOf(settings, 'history.steps'), 250);
  assert.equal(state().drafts.size, 1);
  // Typed on the page "Settings" of another language, it is told under the title of now.
  assert.equal(panel.entries()[0]?.where, panel.titleOf(settings));
});

test('a_change_from_outside_that_waits_for_a_restart_is_listed_at_once', async () => {
  const { panel, server, state } = await talking();
  await panel.load(settings);
  const isListed = () =>
    state().start?.waiting.some(({ path }) => path === 'clipboard.memory') === true;
  assert.equal(isListed(), false);
  server.changeFromOutside(settings, { 'clipboard.memory': 128 }, 'Steve');
  await until('the list names it', isListed);
});

test('a_name_that_was_not_added_waits_and_is_neither_saved_nor_lost', async () => {
  const { panel, server, type, state } = await talking();
  const shop = { plugin: 'shop', page: 'settings' };
  const limits = 'stalls.group-limits';
  await panel.load(shop);
  const page = state().pages[keyOf(shop)];
  const field = page?.state === 'ready' && fieldsOf(page.answer, shop).get(limits);
  assert.ok(field);
  const where = { place: shop, home: shop, where: 'here', field };
  panel.note(where, { '': 'Baker' });
  const only = () => panel.entries().map(({ issue, text }) => [issue, text]);
  assert.deepEqual(only(), [['unadded', '“Baker” was not added yet. Add it or clear it.']]);
  // What is kept in the browser brings it back.
  const [kept] = [...readDrafts(writeDrafts(state().drafts) ?? {}).values()];
  assert.deepEqual(kept?.unadded, { '': 'Baker' });
  // Somebody else changes the value: nothing of it was touched here.
  server.changeFromOutside(shop, { [limits]: { default: 9 } }, 'Steve');
  await until('the new value', () => same(panel.valueOf(shop, limits), { default: 9 }));
  assert.deepEqual(only(), [['unadded', '“Baker” was not added yet. Add it or clear it.']]);
  // With another value typed as well, both wait.
  type(shop, limits, { default: 8 });
  await panel.save();
  assert.deepEqual(panel.valueOf(shop, limits), { default: 8 });
  assert.equal(panel.entries()[0]?.issue, 'unadded');
  panel.note(where, {});
  await panel.save();
  assert.deepEqual([state().drafts.size, panel.valueOf(shop, limits)], [0, { default: 8 }]);
});
