/**
 * @bota/core — pure game logic: types, seeded RNG, match setup, phase/limit
 * reducer, scoring, protocol types. Imports nothing; no IO.
 *
 * Placeholder entry point. The real engine and protocol types arrive with
 * issues #2 (setup), #3 (phase logic & scoring) and #4 (protocol).
 */

/** Wire-protocol version negotiated between server and agents (see docs/PROTOCOL.md). */
export const CORE_PROTOCOL_VERSION = 0 as const;
