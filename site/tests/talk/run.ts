// Lets the site's side of the protocol talk to the game server's side: `ring` at one end, at the
// other the cryptography of Node, or with a program as argument that of this browser.
// usage: node tests/talk/run.ts <host example> [<chromium>]
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { type IncomingMessage, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { build } from 'esbuild';
import { environment } from './environment.ts';
import { type Lines, talk } from './talk.ts';

const [, , program, browser] = process.argv;
if (!program) throw new Error('usage: run.ts <host example> [<chromium>]');
const host = spawn(program, { env: environment(), stdio: ['pipe', 'pipe', 'inherit'] });
const lines: Lines = {
  send: (line) => host.stdin.write(`${line}\n`),
  hear: (call) => createInterface({ input: host.stdout }).on('line', call),
};

async function body(request: IncomingMessage): Promise<string> {
  let text = '';
  for await (const part of request) text += String(part);
  return text;
}

async function inBrowser(browser: string): Promise<string[]> {
  const entry = new URL('page.ts', import.meta.url).pathname;
  const built = await build({ entryPoints: [entry], bundle: true, format: 'esm', write: false });
  const script = built.outputFiles[0]?.text ?? '';
  const profile = await mkdtemp(join(tmpdir(), 'soulpanel-talk-'));
  let finish: (result: string) => void = () => undefined;
  const result = new Promise<string>((done, failed) => {
    finish = done;
    setTimeout(() => failed(new Error('the browser did not finish in 50 s')), 50_000).unref();
  });
  const answer = async (request: IncomingMessage, response: ServerResponse) => {
    // The policy of the service, so that what the site needs is known to be allowed.
    response.setHeader(
      'content-security-policy',
      "default-src 'none'; script-src 'self'; connect-src 'self'",
    );
    if (request.url === '/') {
      response.setHeader('content-type', 'text/html');
      response.end('<!doctype html><script type="module" src="/page.js"></script>');
    } else if (request.url === '/page.js') {
      response.setHeader('content-type', 'text/javascript');
      response.end(script);
    } else if (request.url === '/lines') {
      response.setHeader('content-type', 'text/event-stream');
      lines.hear((line) => response.write(`data: ${line}\n\n`));
    } else if (request.url === '/line') {
      lines.send(await body(request));
      response.end();
    } else if (request.url === '/done') {
      finish(await body(request));
      response.end();
    } else response.writeHead(404).end();
  };
  const server = createServer((request, response) => void answer(request, response));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  const window = spawn(
    browser,
    [
      '--headless',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      `--user-data-dir=${profile}`,
      `http://localhost:${port}/`,
    ],
    { stdio: 'ignore' },
  );
  const gone = new Promise((done) => window.on('close', done));
  try {
    const { done, failed } = JSON.parse(await result) as { done?: string[]; failed?: string };
    if (!done) throw new Error(failed);
    return done;
  } finally {
    window.kill();
    await gone;
    server.closeAllConnections();
    server.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}

try {
  const done = await (browser ? inBrowser(browser) : talk(lines));
  for (const line of done) console.log(`ok  ${line}`);
} finally {
  host.stdin.end();
}
