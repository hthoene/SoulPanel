import type { Cbor } from '../wire/cbor.ts';
import type { Fields } from '../wire/news.ts';

/**
 * What a plugin of a later version might send: kinds, shapes, marks and words nobody has thought of
 * yet. This site has to show all of it, change only what it understands, and lose nothing.
 */
export const newerPage: Fields = {
  title: 'Opening hours',
  help: 'This plugin is newer than the site. What the site does not know, it shows and leaves alone.',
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
          path: 'volume',
          title: 'Volume of the bell',
          help: 'A new kind of field that names a number as its simpler form.',
          mark: 'normal',
          shape: { is: 'whole', from: 0, to: 11, curve: 'log' },
          needle: 'gold',
          else: 'number',
        },
        {
          kind: 'orbit',
          path: 'greeting',
          title: 'Greeting',
          mark: 'normal',
          default: 'Hello',
          shape: { is: 'song', bars: 4 },
          else: { kind: 'hologram', else: { kind: 'text', shape: { is: 'text', most: 40 } } },
        },
        {
          kind: 'choices',
          path: 'days',
          title: 'Days',
          help: 'One of the values is of a kind this site does not know. It stays.',
          mark: 'normal',
          default: [],
          shape: { is: 'list', of: { is: 'word', words: ['monday', 'friday', 'sunday'] } },
        },
        {
          kind: 'switch',
          path: 'bell',
          title: 'Ring the bell',
          mark: 'power-3',
          counts: 'next-full-moon',
          default: true,
          shape: { is: 'yes-no' },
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
          path: 'hours',
          title: 'Hours',
          help: 'Without a simpler form it is shown as it is.',
          mark: 'normal',
          shape: { is: 'week' },
        },
        {
          kind: 'number',
          path: 'temperature',
          title: 'Temperature',
          mark: 'normal',
          shape: { is: 'kelvin' },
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
};
