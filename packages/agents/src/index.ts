/**
 * @bota/agents — reference players: deterministic script bots and the Haiku-4.5
 * LLM agent. Depends on @bota/core and @bota/sdk.
 *
 * Placeholder entry point. The script bots arrive with issue #9 and the LLM
 * agent with issue #11.
 */
import { CORE_PROTOCOL_VERSION } from '@bota/core';
import { SDK_PROTOCOL_VERSION } from '@bota/sdk';

/** Protocol versions the reference agents build on. */
export const AGENTS_PROTOCOL_VERSION = {
  core: CORE_PROTOCOL_VERSION,
  sdk: SDK_PROTOCOL_VERSION,
} as const;
