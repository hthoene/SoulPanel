// The browser's end of run.ts: lines come as events and go as requests.
import { type Lines, talk } from './talk.ts';

const post = (path: string, body: string) => fetch(path, { method: 'POST', body });

let sending: Promise<unknown> = Promise.resolve();
const lines: Lines = {
  send: (line) => {
    sending = sending.then(() => post('/line', line));
  },
  hear: (call) => {
    new EventSource('/lines').onmessage = ({ data }) => call(String(data));
  },
};
try {
  await post('/done', JSON.stringify({ done: await talk(lines) }));
} catch (error) {
  await post('/done', JSON.stringify({ failed: String(error) }));
}
