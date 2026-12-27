// The real parts together: the service with the built site, Chromium with src/wire, and the game
// server's side in Rust. Once directly, once behind each proxy that is named, with the
// configuration of deploy/. usage: node tests/talk/service.ts <folder of the service and the
// example game> <chromium> [<caddy>] [<nginx>]
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { type AddressInfo, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { build } from 'esbuild';
import { Chromium, type Page, until } from './chromium.ts';
import { environment } from './environment.ts';

const [, , programs, browser, ...proxies] = process.argv;
if (!programs || !browser) throw new Error('usage: service.ts <folder> <chromium> [<proxy> ...]');
const here = (path: string) => new URL(path, import.meta.url).pathname;
const work = await mkdtemp(join(tmpdir(), 'soulpanel-service-'));
const running: ChildProcess[] = [];
const chromiums: Chromium[] = [];

function check(right: boolean, what: string): asserts right {
  if (!right) throw new Error(`not as it should be: ${what}`);
}

/** Ports nobody uses at the moment. */
async function ports(count: number): Promise<number[]> {
  const servers = await Promise.all(
    Array.from({ length: count }, async () => {
      const server = createServer();
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      return server;
    }),
  );
  const found = servers.map((server) => (server.address() as AddressInfo).port);
  await Promise.all(servers.map((server) => new Promise((done) => server.close(done))));
  return found;
}

/** A program and what it says, line by line. */
class Program {
  readonly process: ChildProcess;
  readonly lines: string[] = [];
  readonly all: string[] = [];

  constructor(program: string, args: string[], env: Record<string, string> = {}) {
    this.process = spawn(program, args, { env: environment(env) });
    running.push(this.process);
    for (const stream of [this.process.stdout, this.process.stderr]) {
      if (!stream) continue;
      createInterface({ input: stream }).on('line', (line) => {
        this.lines.push(line);
        this.all.push(line);
      });
    }
  }

  /** Waits for a line that begins like this and forgets everything before. */
  says(start: string, seconds?: number): Promise<string> {
    const look = () => {
      const place = this.lines.findIndex((line) => line.startsWith(start));
      return Promise.resolve(place >= 0 && this.lines.splice(0, place + 1).at(-1));
    };
    return until(`"${start}", but: ${this.all.slice(-5).join(' | ')}`, look, seconds).then(String);
  }

  hear(line: string): void {
    this.process.stdin?.write(`${line}\n`);
  }

  async stop(): Promise<void> {
    const gone = new Promise((done) => this.process.on('close', done));
    this.process.kill();
    await gone;
  }
}

async function site(): Promise<string> {
  const folder = join(work, 'site');
  await mkdir(folder);
  await cp(here('../../dist'), join(folder, '1'), { recursive: true });
  await build({
    entryPoints: [here('panel.ts')],
    outfile: join(folder, '1/panel.js'),
    bundle: true,
    format: 'esm',
    logLevel: 'error',
  });
  const page = '<!doctype html><title>Trial</title><script type="module" src="panel.js"></script>';
  await writeFile(join(folder, '1/panel.html'), page);
  return folder;
}

/** A proxy with the configuration of deploy/. Gives its addresses with and without encryption. */
async function proxy(program: string, service: number): Promise<[string, string, Program]> {
  const [secure = 0, plain = 0] = await ports(2);
  const folder = await mkdtemp(join(work, 'proxy-'));
  const name = program.includes('nginx') ? 'nginx.conf' : 'Caddyfile';
  let text = await readFile(here(`../../../deploy/${name}`), 'utf8');
  const file = join(folder, name);
  let started: Program;
  if (name === 'Caddyfile') {
    // For the certificate of localhost Caddy is its own authority.
    const options = '{\n\tadmin off\n\tskip_install_trust\n\tauto_https disable_redirects\n}\n';
    text = `${options}${text.replace('{$DOMAIN:panel.example.org}', `https://localhost:${secure}, http://localhost:${plain}`)}`;
    await writeFile(file, text);
    started = new Program(program, ['run', '--config', file], {
      SERVICE: `127.0.0.1:${service}`,
      XDG_DATA_HOME: folder,
      XDG_CONFIG_HOME: folder,
    });
  } else {
    const [key, certificate] = [join(folder, 'key.pem'), join(folder, 'certificate.pem')];
    const subject = ['-subj', '/CN=localhost', '-days', '1'];
    execFileSync(
      'openssl',
      ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', certificate].concat(
        subject,
      ),
      { stdio: 'ignore' },
    );
    text = text
      .replace('listen 443 ssl;', `listen 127.0.0.1:${secure} ssl; listen 127.0.0.1:${plain};`)
      .replace('listen [::]:443 ssl;', '')
      .replaceAll('panel.example.org;', 'localhost;')
      .replace(/ssl_certificate .*/, `ssl_certificate ${certificate};`)
      .replace(/ssl_certificate_key .*/, `ssl_certificate_key ${key};`)
      .replace('127.0.0.1:8080', `127.0.0.1:${service}`);
    const own = ['client_body', 'proxy', 'fastcgi', 'uwsgi', 'scgi']
      .map((kind) => `${kind}_temp_path ${folder}/${kind};`)
      .join('\n');
    text = `daemon off; pid ${folder}/pid; error_log stderr; events {}\nhttp { ${own}\n${text} }`;
    await writeFile(file, text);
    started = new Program(program, ['-c', file, '-p', folder]);
  }
  const [open, closed] = [`http://localhost:${plain}`, `https://localhost:${secure}`];
  await until(`${name} answers`, () =>
    fetch(`${open}/healthz`).then(
      ({ ok }) => ok,
      () => false as const,
    ),
  );
  return [closed, open, started];
}

/** Waits until a page has heard this, and gives it. */
async function hears(page: Page, start: string, seconds?: number): Promise<string> {
  const all: string[] = [];
  const look = async () => {
    all.push(...(await page.see<string[]>('globalThis.panel?.heard() ?? []')));
    return all.find((line) => line.startsWith(start));
  };
  return until(`${start}, but heard: ${all.join()}`, look, seconds);
}

async function trial(way: string, folder: string, program?: string) {
  const chromium = await Chromium.start(browser ?? '');
  chromiums.push(chromium);
  const [port = 0] = await ports(1);
  const start = () =>
    new Program(join(programs ?? '', 'soulpanel-service'), [], {
      SOULPANEL_LISTEN: `127.0.0.1:${port}`,
      SOULPANEL_SITE: folder,
      SOULPANEL_TRUSTED_PROXIES: program ? '127.0.0.1' : '',
      SOULPANEL_LOG_ADDRESSES: 'true',
    });
  let service = start();
  await service.says('SoulPanel service');
  const direct = `http://localhost:${port}`;
  const [address, open, between] = program ? await proxy(program, port) : [direct, direct];
  const game = new Program(join(programs ?? '', 'examples/game'), [
    `${open}/ws`.replace('http', 'ws'),
  ]);
  const link = (await game.says('link ')).slice('link '.length);
  await game.says('here');
  const done = (what: string) => console.log(`ok  ${way}: ${what}`);
  const enter = (text = link) => chromium.page(`${address}/1/panel.html#${text}`);

  const mine = await enter();
  const code = (await hears(mine, 'code ')).slice('code '.length);
  const theirs = await enter();
  const other = (await hears(theirs, 'code ')).slice('code '.length);
  game.hear(`type ${['000000', '000001', '000002'].find((c) => c !== code && c !== other) ?? ''}`);
  await game.says('typed Wrong');
  game.hear(`type ${code}`);
  await hears(mine, 'open');
  await hears(theirs, 'end used');
  await hears(await enter(), 'end used');
  done('the typed code lets one browser in; a leaked link is worth nothing, before and after');

  const small = await mine.see<number>('panel.ask(20)');
  const large = await mine.see<number>('panel.ask(1048576)');
  done(`20 bytes there and back in ${small} ms, 1 MB in ${large} ms`);

  await mine.call('Page.reload');
  await hears(mine, 'open');
  game.hear('restart');
  await hears(mine, 'lost');
  await hears(mine, 'open');
  await mine.see('panel.ask(300)');
  done('reloading the page and restarting the game server need no new code');

  service.process.kill();
  await service.says('stopped');
  await game.says(`gone 4009`);
  await hears(mine, 'lost');
  const records = service.all;
  service = start();
  await game.says('here');
  await hears(mine, 'open', 40);
  await mine.see('panel.ask(300)');
  done('after a restart of the service both sides find each other again');

  const wrong = await enter(link.slice(0, 60) + (link.endsWith('AAAAA') ? 'BBBBB' : 'AAAAA'));
  await hears(wrong, 'refused');
  const page = await chromium.page(`${address}/1/`);
  await until('the site is drawn', () =>
    page.see<boolean>("(document.getElementById('root')?.childElementCount ?? 0) > 0"),
  );
  check(chromium.complaints.length === 0, chromium.complaints.join('\n'));
  await page.see("fetch('http://127.0.0.1:1/').catch(() => 0)");
  await until('a complaint about something forbidden', () =>
    Promise.resolve(chromium.complaints.length > 0),
  );
  done('a link to another server is refused, and the site needs nothing its policy forbids');

  await game.stop();
  await service.stop();
  await between?.stop();
  const said = [...records, ...service.all, ...(between?.all ?? [])].join('\n');
  for (let at = 1; at + 12 <= link.length; at += 4) {
    check(!said.includes(link.slice(at, at + 12)), `a part of the link in a log: ${said}`);
  }
  check(!said.includes('panel.html'), `a page's address in a log: ${said}`);
  done('no log holds a part of the link or the address of a page');
}

try {
  const folder = await site();
  await Promise.all([
    trial('directly', folder),
    ...proxies.map((program) => trial(program.split('/').at(-1) ?? '', folder, program)),
  ]);
} finally {
  for (const program of running) program.kill('SIGKILL');
  await Promise.all(chromiums.map((chromium) => chromium.stop()));
  await rm(work, { recursive: true, force: true, maxRetries: 5 });
}
