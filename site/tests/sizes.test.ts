// Holds goals G8 to G11 of the specification: what goes over the wire on a large server.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { talking, until } from './talking.ts';

const KB = 1024;
const signal = new AbortController().signal;

test('messages_of_a_large_server_stay_small', async () => {
  const sent: { what: string; bytes: number }[] = [];
  const { panel, session, server } = await talking((made) => {
    made.on.add('many');
    made.onSent = (what, bytes) => sent.push({ what, bytes });
  });
  const last = (what: string) => sent.findLast((one) => one.what === what)?.bytes ?? Infinity;
  assert.ok(last('start') <= 15 * KB, `list of 100 plugins: ${last('start')}`);

  const place = { plugin: 'homes', page: 'general' };
  await session.page(place);
  const whole = last('page');
  await session.page(place);
  const values = last('page');
  assert.ok(values <= 2 * KB, `50 values: ${values}`);
  assert.ok(whole - values <= 8 * KB, `description of 50 settings: ${whole - values}`);

  const query = {
    search: '',
    where: {},
    sort: [{ path: 'price', down: true }],
    page: 1,
    size: 100,
  };
  const rows = await session.list({ plugin: 'chat', page: 'entries' }, 'entries', query, signal);
  assert.equal(rows.rows.length, 100);
  assert.ok(last('list') <= 10 * KB, `100 rows: ${last('list')}`);

  const settings = { plugin: 'souledit', page: 'settings' };
  await panel.load(settings);
  server.changeFromOutside(settings, { 'history.steps': 7 }, 'Steve');
  await until('the news', () => last('news changed') < Infinity);
  assert.ok(last('news changed') < 512, `a changed value: ${last('news changed')}`);
});
