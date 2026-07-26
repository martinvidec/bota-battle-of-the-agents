/**
 * @bota/sdk — agent client that wraps wire protocol v0; the entry point for
 * third-party agents. Depends on @bota/core.
 */
import { PROTOCOL_VERSION } from '@bota/core';

export * from './events.js';
export * from './client.js';

/** Protocol version this SDK speaks; kept in lockstep with @bota/core. */
export const SDK_PROTOCOL_VERSION = PROTOCOL_VERSION;
