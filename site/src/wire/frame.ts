import type { Bytes } from './bytes.ts';
import { FRAME_HEAD, MAX_FRAME, PAD_TO, PIECE } from './limits.ts';
import { Refused } from './refused.ts';

const KINDS = ['question', 'answer', 'news', 'greeting'] as const;
const PACKED = 1;
const MORE = 2;

export type Kind = (typeof KINDS)[number];

/** What is sealed. The bytes are described in `crates/soulpanel-wire/src/frame.rs`. */
export type Frame = {
  readonly kind: Kind;
  /** The number of the question; 0 for news and greetings. */
  readonly number: number;
  /** Whether the body, once put together, has to be unpacked. */
  readonly packed: boolean;
  /** Whether the next frame goes on with the same body. */
  readonly more: boolean;
  readonly body: Bytes;
};

export function writeFrame({ kind, number, packed, more, body }: Frame): Bytes {
  const whole = Math.ceil((FRAME_HEAD + body.length) / PAD_TO) * PAD_TO;
  if (whole > MAX_FRAME) throw new Refused('too-large');
  const bytes = new Uint8Array(whole);
  const head = new DataView(bytes.buffer);
  head.setUint8(0, KINDS.indexOf(kind) + 1);
  head.setUint8(1, (packed ? PACKED : 0) | (more ? MORE : 0));
  head.setUint32(2, number);
  head.setUint32(6, body.length);
  bytes.set(body, FRAME_HEAD);
  return bytes;
}

export function readFrame(bytes: Bytes): Frame {
  if (bytes.length > MAX_FRAME) throw new Refused('too-large');
  if (bytes.length < FRAME_HEAD) throw new Refused('frame');
  const head = new DataView(bytes.buffer, bytes.byteOffset, FRAME_HEAD);
  const kind = KINDS[head.getUint8(0) - 1];
  const flags = head.getUint8(1);
  const number = head.getUint32(2);
  const end = FRAME_HEAD + head.getUint32(6);
  const more = (flags & MORE) !== 0;
  if (
    !kind ||
    flags > (PACKED | MORE) ||
    (number !== 0 && (kind === 'news' || kind === 'greeting')) ||
    end > bytes.length ||
    (more && end !== FRAME_HEAD + PIECE) ||
    bytes.subarray(end).some((byte) => byte !== 0)
  ) {
    throw new Refused('frame');
  }
  const packed = (flags & PACKED) !== 0;
  return { kind, number, packed, more, body: bytes.subarray(FRAME_HEAD, end) };
}
