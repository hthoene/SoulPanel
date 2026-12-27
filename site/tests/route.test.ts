// The address of a page, in a browser that takes only some changes of it, as Safari does.
import assert from 'node:assert/strict';
import { test } from 'node:test';

test('a_search_goes_on_while_the_browser_refuses_addresses', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const location = { hash: '#/shop/items' };
  let left = 1;
  const history = {
    state: null,
    replaceState: (_: unknown, __: string, address: string) => {
      if (left-- <= 0) throw new Error('more than 100 times per 10 seconds');
      location.hash = address;
    },
  };
  Object.assign(globalThis, { location, history, addEventListener: () => undefined });
  const { now, replace } = await import('../src/route.ts');
  const search = () => now().query.get('search');

  replace('#/shop/items?search=a');
  assert.equal(location.hash, '#/shop/items?search=a');
  replace('#/shop/items?search=ab');
  assert.equal(search(), 'ab');

  left = 1;
  context.mock.timers.tick(1000);
  assert.equal(location.hash, '#/shop/items?search=ab');

  // Whoever has gone on meanwhile is not taken back.
  replace('#/shop/items?search=abc');
  location.hash = '#/shop/settings';
  left = 1;
  context.mock.timers.tick(1000);
  assert.equal(location.hash, '#/shop/settings');
  assert.equal(now().place?.page, 'settings');
});
