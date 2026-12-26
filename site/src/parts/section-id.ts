import type { Block } from '../protocol.ts';

/**
 * What the list of contents leads to. Never the id of a plugin alone: in a new tab the address could
 * be the link of a session with somebody else's server.
 */
export const sectionId = ({ id }: Block): string => `section:${id}`;
