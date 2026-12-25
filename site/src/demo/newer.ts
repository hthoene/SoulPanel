import type { Cbor } from '../wire/cbor.ts';
import type { Fields } from '../wire/news.ts';

const WEEK = [{ value: 'monday' }, { value: 'friday' }, { value: 'sunday' }];

/**
 * What a plugin of a later version might send: kinds, shapes, marks and words nobody has thought of
 * yet. This site has to show all of it, change only what it understands, and lose nothing.
 */
export const newerPage: Fields = {
  mood: 'sunny',
  blocks: [
    {
      kind: 'section',
      id: 'known',
      title: 'What an older site can still do',
      corners: 'round',
      blocks: [
        {
          kind: 'dial',
          id: 'volume',
          path: 'volume',
          title: 'Volume of the bell',
          help: 'A new kind of field. Its shape says enough to draw a number.',
          mark: 'normal',
          shape: { kind: 'whole', from: 0, to: 11, curve: 'log' },
          needle: 'gold',
        },
        {
          kind: 'orbit',
          id: 'greeting',
          path: 'greeting',
          title: 'Greeting',
          mark: 'normal',
          default: 'Hello',
          shape: { kind: 'song', bars: 4 },
          else: { kind: 'hologram', else: { kind: 'field', shape: { kind: 'text', most: 40 } } },
        },
        {
          kind: 'field',
          id: 'days',
          path: 'days',
          title: 'Days',
          help: 'One of the values is of a kind this site does not know. It stays.',
          mark: 'normal',
          default: [],
          shape: { kind: 'list', of: { kind: 'word', words: WEEK } },
        },
        {
          kind: 'field',
          id: 'bell',
          path: 'bell',
          title: 'Ring the bell',
          mark: 'power-3',
          counts: 'next-full-moon',
          default: true,
          shape: { kind: 'yes-no' },
        },
      ],
    },
    {
      kind: 'section',
      id: 'unknown',
      title: 'What needs a newer site',
      blocks: [
        {
          kind: 'calendar',
          id: 'hours',
          path: 'hours',
          title: 'Hours',
          help: 'Without a simpler form it is shown as it is.',
          mark: 'normal',
          shape: { kind: 'week' },
        },
        {
          kind: 'field',
          id: 'temperature',
          path: 'temperature',
          title: 'Temperature',
          mark: 'normal',
          shape: { kind: 'kelvin' },
        },
      ],
    },
    {
      kind: 'carousel',
      id: 'later',
      title: 'A new block with fields in it',
      blocks: [
        {
          kind: 'field',
          id: 'opens',
          path: 'opens',
          title: 'Opens at',
          mark: 'normal',
          default: 8,
          shape: { kind: 'hour', else: { kind: 'whole', from: 0, to: 23 } },
        },
      ],
    },
    { kind: 'aquarium', id: 'fish', title: 'Fish', help: 'A block without a value.' },
  ],
};

export const newerValues: Readonly<Record<string, Cbor>> = {
  volume: 7,
  greeting: 'Hello',
  days: ['monday', 'someday', { from: 'may', to: 'june' }],
  bell: true,
  hours: { monday: ['08:00', '17:00'], sunday: 'closed' },
  temperature: 293.15,
  opens: 8,
};
