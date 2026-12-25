// A browser for scripts/trial.py: usage: node browser.ts <chromium>. Each line of stdin is one order
// as JSON, answered by one line with `is` or `failed`.
//   {open: address}            a page in a browser of its own; the later orders are about it
//   {see: expression}          its value in the page
//   {until: expression}        waits until it is something, and gives it
//   {type: text, into: selector}   replaces what is in a field, as a person does
import { createInterface } from 'node:readline';
import { Chromium, type Page, until } from '../site/tests/talk/chromium.ts';

type Order = Partial<Record<'open' | 'see' | 'until' | 'type' | 'into', string>>;

const chromium = await Chromium.start(process.argv[2] ?? '');
let page: Page | undefined;

async function follow({ open, see, until: wanted, type, into }: Order): Promise<unknown> {
  if (open !== undefined) {
    page = await chromium.page(open);
    return null;
  }
  const here = page;
  if (!here) throw new Error('no page is open');
  if (wanted !== undefined) {
    // While a page is being loaded there is nothing to see.
    const look = () => here.see<unknown>(wanted).then((is) => is || undefined, () => undefined);
    try {
      return await until(wanted, look);
    } catch (error) {
      throw new Error(`${String(error)}\n${await here.see<string>('document.body.innerText')}`);
    }
  }
  if (type !== undefined) {
    const field = `document.querySelector(${JSON.stringify(into)})`;
    await here.see(`${field}.focus(); ${field}.select()`);
    return here.call(type ? 'Input.insertText' : 'Input.dispatchKeyEvent', {
      ...(type ? { text: type } : { type: 'keyDown', key: 'Delete', windowsVirtualKeyCode: 46 }),
    });
  }
  return here.see(see ?? '');
}

console.log(JSON.stringify({ is: 'ready' }));
for await (const line of createInterface({ input: process.stdin })) {
  const answer = await follow(JSON.parse(line) as Order).then(
    (is) => ({ is, complaints: chromium.complaints.splice(0) }),
    (error: unknown) => ({ failed: String(error) }),
  );
  console.log(JSON.stringify(answer));
}
await chromium.stop();
