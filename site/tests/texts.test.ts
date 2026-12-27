// Every text of the site can be translated, and a language that is added in `lang/` has all of them.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { type Dictionary, ENGLISH, plural, rich, speak, t } from '../src/text.ts';
import { readNumber, typable } from '../src/values.ts';
import { findTexts } from './texts.ts';

const { texts, bare } = findTexts();
const folder = new URL('../lang/', import.meta.url);
/** What stands in a text for something else, in any order. */
const holes = (text: string) => (text.match(/\{\w+\}|<\/?\w+>/g) ?? []).toSorted().join(' ');

test('every_text_people_read_can_be_translated', () => {
  assert.deepEqual(bare, []);
});

for (const file of existsSync(folder) ? readdirSync(folder) : []) {
  const own = JSON.parse(readFileSync(new URL(file, folder), 'utf8')) as Dictionary;
  const isRead = Boolean(own['@read']);
  const keys = Object.keys(own).filter((key) => !key.startsWith('@'));

  test(`${file}_has_no_text_the_site_does_not_have`, () => {
    assert.deepEqual(
      keys.filter((key) => !texts.has(key)),
      [],
    );
  });

  test(`${file}_leaves_out_nothing_that_stands_in_a_text`, () => {
    const wrong = keys.filter((key) => {
      const value = own[key] ?? '';
      const forms = typeof value === 'string' ? [value] : Object.values(value);
      // The form for one may say it in a word.
      const known = [holes(key), holes(texts.get(key) ?? key)];
      return !forms.every((form) => known.includes(holes(form)));
    });
    assert.deepEqual(wrong, []);
  });

  test(`${file}_has_all_texts`, { skip: !isRead && 'It is not delivered yet.' }, () => {
    assert.deepEqual(
      [...texts.keys()].filter((key) => !Object.hasOwn(own, key)),
      [],
    );
  });
}

test('texts_numbers_and_elements_follow_the_language', () => {
  speak({
    locale: 'de',
    texts: {
      Undo: 'Rückgängig',
      '{n} changes': { one: '{n} Änderung', other: '{n} Änderungen' },
      'Type <code>{what}</code>.': '<code>{what}</code> eingeben.',
    },
  });
  try {
    assert.deepEqual([t('Undo'), t('Nobody knows this')], ['Rückgängig', 'Nobody knows this']);
    const changes = (n: number) => plural(n, '{n} change', '{n} changes');
    assert.deepEqual([changes(1), changes(1500)], ['1 Änderung', '1.500 Änderungen']);
    const code = (inner: string) => createElement('b', null, inner);
    const drawn = renderToStaticMarkup(
      rich('Type <code>{what}</code>.', { code }, { what: '<i>' }),
    );
    assert.equal(drawn, '<b>&lt;i&gt;</b> eingeben.');
    assert.deepEqual(['1,5', '1.500', '2.5', 'x'].map(readNumber), [1.5, 1500, 2.5, 'x']);
    assert.equal(typable(0.25), '0,25');
  } finally {
    speak(ENGLISH);
  }
  assert.deepEqual([readNumber('1,500.5'), typable(0.25)], [1500.5, '0.25']);
});
