/**
 * @bota/core — pure game logic: types, seeded RNG, match setup, and (in later
 * issues) the phase/limit reducer, scoring, and protocol types. Imports
 * nothing; no IO.
 */

/** Wire-protocol version negotiated between server and agents (see docs/PROTOCOL.md). */
export const CORE_PROTOCOL_VERSION = 0 as const;

export * from './types.js';
export * from './rng.js';
export * from './setup.js';
export * from './match.js';
export * from './scoring.js';
