/**
 * @bota/server — WebSocket gateway, match orchestrator, event-log and
 * transcript writers, CLI. Depends on @bota/core.
 *
 * The gateway (issue #5) is in place; the orchestrator and transcript writer
 * arrive with issues #6–#7.
 */
import { PROTOCOL_VERSION } from '@bota/core';

export * from './session.js';
export * from './queue.js';
export * from './validate.js';
export * from './gateway.js';
export * from './eventlog.js';
export * from './orchestrator.js';
export * from './transcript.js';
export * from './cli.js';

/** Protocol version this server speaks; kept in lockstep with @bota/core. */
export const SERVER_PROTOCOL_VERSION = PROTOCOL_VERSION;
