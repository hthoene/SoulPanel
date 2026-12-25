/** The bounds of the protocol, the same as in `crates/soulpanel-wire/src/limits.rs`. */

export const VERSION = 1;
/** A sealed message, as the service passes it on. */
export const MAX_SEALED = 256 * 1024;
/** What sealing adds: the tag of AES-GCM. */
export const TAG = 16;
/** What we send is filled up to a multiple of this, so that lengths tell less. */
export const PAD_TO = 256;
/** A frame with its padding. */
export const MAX_FRAME = Math.floor((MAX_SEALED - TAG) / PAD_TO) * PAD_TO;
export const FRAME_HEAD = 10;
/** The part of a body one frame can hold. */
export const PIECE = MAX_FRAME - FRAME_HEAD;
/** A body, put together and unpacked. */
export const MAX_BODY = 1024 * 1024;
/** Messages in one direction with the same key. */
export const MAX_MESSAGES = 2 ** 32;
