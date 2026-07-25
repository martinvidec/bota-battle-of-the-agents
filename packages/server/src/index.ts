/**
 * @bota/server — WebSocket gateway, match orchestrator, event-log and
 * transcript writers, CLI. Depends on @bota/core.
 *
 * Placeholder entry point. The gateway, orchestrator and transcript writer
 * arrive with issues #5–#7.
 */
import { CORE_PROTOCOL_VERSION } from '@bota/core';

/** Protocol version this server speaks; kept in lockstep with @bota/core. */
export const SERVER_PROTOCOL_VERSION = CORE_PROTOCOL_VERSION;
