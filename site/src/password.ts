// The page the service shows instead of the panel while it wants a password. It stands at the same
// address, so the link behind the # is still there when the page is loaded again.
const WHERE = '/password';
const TRIED = 'soulpanel.password-tried';

const form = document.querySelector('form');
const field = document.querySelector('input');

/** Letters of any language, in a header that takes only a few. */
const written = (text: string) =>
  Array.from(new TextEncoder().encode(text), (byte) => byte.toString(16).padStart(2, '0')).join('');

/** Loads the page again, by another address: after a click on another website some browsers send no
 * cookie for the same one, however often it is loaded. */
function enter(): void {
  const { pathname, search, hash } = location;
  location.replace(`${pathname}${search ? '' : '?in'}${hash}`);
}

function say(status: string | undefined): void {
  for (const line of document.querySelectorAll<HTMLElement>('[data-said]')) {
    line.hidden = line.dataset.said !== status;
  }
}

async function send(password: string): Promise<void> {
  const authorization = `SoulPanel ${written(password)}`;
  const status = await fetch(WHERE, { method: 'POST', headers: { authorization } }).then(
    (answer) => answer.status,
    () => 0,
  );
  if (status === 204) enter();
  else say([403, 429].includes(status) ? String(status) : 'other');
}

form?.addEventListener('submit', (event) => {
  event.preventDefault();
  say(undefined);
  void send(field?.value.trim() ?? '');
});

// A browser does not send the cookie when a link on another website is clicked. From here it does, so
// the page is loaded once more. Only once, or a browser without the cookie would never stop.
if (sessionStorage.getItem(TRIED) === null) {
  const answer = await fetch(WHERE).catch(() => undefined);
  if (answer?.status === 204) {
    sessionStorage.setItem(TRIED, '');
    enter();
  }
} else {
  sessionStorage.removeItem(TRIED);
}

export {};
