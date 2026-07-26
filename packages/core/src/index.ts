/**
 * @bota/core — pure game logic: types, seeded RNG, match setup, and (in later
 * issues) the phase/limit reducer, scoring, and protocol types. Imports
 * nothing; no IO.
 */

export * from './types.js';
export * from './rng.js';
export * from './setup.js';
export * from './match.js';
export * from './scoring.js';
export * from './protocol.js';

import { PROTOCOL_VERSION } from './protocol.js';

/**
 * Wire-protocol version negotiated between server and agents (see docs/PROTOCOL.md).
 * @deprecated Use {@link PROTOCOL_VERSION}; kept as an alias.
 */
export const CORE_PROTOCOL_VERSION = PROTOCOL_VERSION;
