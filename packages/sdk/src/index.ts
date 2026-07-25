/**
 * @bota/sdk — agent client that wraps the wire protocol; the entry point for
 * third-party agents. Depends on @bota/core.
 *
 * Placeholder entry point. The real client arrives with issue #8.
 */
import { CORE_PROTOCOL_VERSION } from '@bota/core';

/** Protocol version this SDK speaks; kept in lockstep with @bota/core. */
export const SDK_PROTOCOL_VERSION = CORE_PROTOCOL_VERSION;
