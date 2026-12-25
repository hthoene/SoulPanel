/** The bounds of the protocol, the same as in `crates/soulpanel-wire/src/limits.rs`. Those of a
 * sealed message and a body are the least every side takes; `Most` names more. */

export const VERSION = 1;
/** A sealed message, as the service passes it on. */
export const MAX_SEALED = 256 * 1024;
/** What sealing adds: the tag of AES-GCM. */
export const TAG = 16;
/** What we send is filled up to a multiple of this, so that lengths tell less. */
export const PAD_TO = 256;
export const FRAME_HEAD = 10;
/** A frame with its padding, in a sealed message of this size. */
export const frameIn = (message: number): number => Math.floor((message - TAG) / PAD_TO) * PAD_TO;
/** The part of a body the smallest of these frames can hold, so the least a piece holds that is not
 * the last. */
export const PIECE = frameIn(MAX_SEALED) - FRAME_HEAD;
/** A body, put together and unpacked. */
export const MAX_BODY = 1024 * 1024;
/** Browsers a room takes at least. */
export const MAX_BROWSERS = 8;
/** Messages in one direction with the same key. */
export const MAX_MESSAGES = 2 ** 32;

/** What a side takes. What is missing or smaller counts as the least. */
export type Most = { readonly message: number; readonly body: number };
export const LEAST: Most = { message: MAX_SEALED, body: MAX_BODY };

/** Reads what a side says about it. */
export function readMost(value: unknown): Most {
  if (typeof value !== 'object' || value === null) return LEAST;
  const { message, body }: { message?: unknown; body?: unknown } = value;
  return {
    message: Math.max(typeof message === 'number' ? message : 0, LEAST.message),
    body: Math.max(typeof body === 'number' ? body : 0, LEAST.body),
  };
}
