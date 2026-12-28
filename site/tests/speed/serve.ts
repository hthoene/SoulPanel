// The built site with the policy of the service, and the made-up game server behind a real
// WebSocket, over a line that is as slow as wanted.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { MadeUpServer } from '../../src/demo/server.ts';
import { headersOf } from '../../src/demo/serving.ts';
import type { Bytes } from '../../src/wire/bytes.ts';
import { pause } from '../talk/chromium.ts';

/** `trip`: ms there and back. `rate`: bytes per ms to the browser. */
export type Net = { readonly trip: number; readonly rate: number };

const DIST = new URL('../../dist/', import.meta.url);

/** The least of a WebSocket that the site needs: whole messages of bytes, and the end. */
function socket(stream: Duplex, hear: (message: Bytes) => void) {
  let rest = Buffer.alloc(0);
  const frame = (kind: number, body: Uint8Array) => {
    const { length } = body;
    const head = Buffer.alloc(length < 126 ? 2 : length < 65_536 ? 4 : 10);
    head[0] = 0x80 | kind;
    head[1] = length < 126 ? length : length < 65_536 ? 126 : 127;
    if (head.length === 4) head.writeUInt16BE(length, 2);
    if (head.length === 10) head.writeBigUInt64BE(BigInt(length), 2);
    if (!stream.destroyed) stream.write(Buffer.concat([head, body]));
  };
  stream.on('data', (piece: Buffer) => {
    rest = Buffer.concat([rest, piece]);
    for (;;) {
      const short = (rest[1] ?? 0) & 127;
      const head = short < 126 ? 2 : short === 126 ? 4 : 10;
      if (rest.length < head + 4) return;
      const long = head === 10 ? Number(rest.readBigUInt64BE(2)) : 0;
      const length = head === 2 ? short : head === 4 ? rest.readUInt16BE(2) : long;
      const end = head + 4 + length;
      if (rest.length < end) return;
      const mask = rest.subarray(head, head + 4);
      const body = Uint8Array.from(rest.subarray(head + 4, end), (byte, at) => {
        return byte ^ (mask[at % 4] ?? 0);
      });
      if (((rest[0] ?? 0) & 15) === 2) hear(body);
      else if (((rest[0] ?? 0) & 15) === 8) stream.end();
      rest = rest.subarray(end);
    }
  });
  return {
    send: (body: Uint8Array) => frame(2, body),
    close: (code: number) => {
      if (code === 1006) stream.destroy();
      else frame(8, Uint8Array.of(code >> 8, code & 255));
    },
  };
}

export async function serve(net: Net) {
  let kept: string | null = null;
  const server = await MadeUpServer.start({ read: () => kept, write: (text) => (kept = text) });
  server.delay = 0;
  server.on.add('many');

  // Everything to the browser shares one line, one after the other.
  let free = 0;
  const arrive = async (bytes: number) => {
    free = Math.max(Date.now() + net.trip / 2, free) + bytes / net.rate;
    await pause(free - Date.now());
  };
  const trips = (count: number) => pause(net.trip * count);
  let isFirst = true;
  let font: Promise<unknown> = Promise.resolve();
  // After an update: `old` until the page is opened anew, and the files it asks for are gone.
  let website: 'first' | 'old' | 'new' = 'first';
  const http = createServer((request, response) => {
    void (async () => {
      const file = (request.url ?? '').replace(/^\/1\/|\?.*/g, '') || 'index.html';
      // Connecting with encryption costs two trips.
      const first = isFirst;
      isFirst = false;
      await trips(first ? 2.5 : 0.5);
      if (file.endsWith('.woff2')) await font;
      const isPage = file === 'index.html';
      if (isPage && website === 'old' && request.headers['sec-fetch-dest'] === 'document') {
        website = 'new';
      }
      let raw = await readFile(new URL(file, DIST)).catch(() => null);
      if (raw && isPage && website !== 'first') {
        raw = Buffer.from(raw.toString().replace(/(main-\w+\.js)/, '$1?new'));
      }
      if (!raw || (!isPage && website === 'old')) return response.writeHead(404).end();
      const isPacked = !file.endsWith('.woff2');
      const body = isPacked ? gzipSync(raw) : raw;
      await arrive(body.length);
      response.writeHead(200, {
        ...headersOf(file),
        ...(isPacked && { 'content-encoding': 'gzip' }),
        'cache-control': isPage ? 'no-cache' : 'public, max-age=31536000, immutable',
      });
      return response.end(body);
    })();
  });
  const streams = new Set<Duplex>();
  http.on('upgrade', (request, stream) => {
    streams.add(stream);
    stream.on('error', () => stream.destroy());
    const accept = createHash('sha1')
      .update(`${request.headers['sec-websocket-key'] ?? ''}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    const upgrade = 'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade';
    let turn = trips(3).then(() => {
      stream.write(`${upgrade}\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    });
    const line = server.host.connect({
      open: () => undefined,
      message: (bytes) => {
        // Under way at once: several answers do not wait for each other to arrive.
        const there = arrive(bytes.length);
        turn = turn.then(() => there).then(() => browser.send(bytes));
      },
      closed: (code) => {
        turn = turn.then(() => browser.close(code));
      },
    });
    const browser = socket(stream, (message) => {
      void trips(0.5).then(() => line.send(message));
    });
    stream.on('close', () => line.close());
  });
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done));
  const { port } = http.address() as AddressInfo;
  return {
    server,
    /** The service has started again with a newer website. */
    update: () => {
      website = 'old';
    },
    /** Holds the font back until the function it gives is called. */
    holdFont: () => {
      const { promise, resolve } = Promise.withResolvers<unknown>();
      font = promise;
      return () => resolve(undefined);
    },
    link: async () => `http://localhost:${port}/1/#${await server.host.link()}`,
    stop: () => {
      for (const stream of streams) stream.destroy();
      http.closeAllConnections();
      http.close();
    },
  };
}
