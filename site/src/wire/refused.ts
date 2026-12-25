export type Why =
  /** Not a link of SoulPanel, or a damaged one. */
  | 'link'
  /** Another main version of the protocol. */
  | 'version'
  /** Shorter or longer than such a message can be. */
  | 'length'
  /** A key that is none, or not the one the link names. */
  | 'key'
  /** A signature that does not fit. */
  | 'proof'
  /** Changed, repeated, left out, out of order, or sealed with another key. */
  | 'seal'
  /** Opened, but not a frame as the protocol has it. */
  | 'frame'
  /** The body does not hold what it should. */
  | 'body'
  /** More than the limits allow. */
  | 'too-large'
  /** A message that has no place at this moment. */
  | 'order'
  /** All numbers of this connection are used up. */
  | 'spent'
  /** The connection is over, also after any other refusal. */
  | 'closed';

/** A message, link or key was not accepted. The words are those of the Rust side. */
export class Refused extends Error {
  readonly why: Why;

  constructor(why: Why) {
    super(`refused: ${why}`);
    this.why = why;
  }
}
