/**
 * A page can have hundreds of rows, too many for one picture. The first ones are drawn with it, and
 * the others in the pictures after it, from top to bottom. Until then `data-later` lets the browser
 * guess how high they are; nobody has seen them yet, so nothing moves under a finger.
 */
const FIRST = 24;
const EACH = 12;

const late = new Set<HTMLElement>();
let atOnce = 0;
let isGoing = false;

function goOn(): void {
  atOnce = 0;
  let count = 0;
  for (const row of late) {
    if (count++ === EACH) break;
    show(row);
  }
  isGoing = late.size > 0;
  if (isGoing) requestAnimationFrame(goOn);
}

function show(row: HTMLElement): void {
  delete row.dataset.later;
  late.delete(row);
}

/** For the `ref` of each row. */
export function drawLater(row: HTMLElement | null) {
  if (!row) return undefined;
  if (!isGoing) {
    isGoing = true;
    requestAnimationFrame(goOn);
  }
  if (atOnce++ >= FIRST) {
    row.dataset.later = '';
    late.add(row);
  }
  return () => show(row);
}

/** Before going to one of them: what is above it must have its height. */
export function drawAll(): void {
  for (const row of late) show(row);
}
