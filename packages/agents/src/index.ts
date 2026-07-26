/**
 * @bota/agents — reference players: deterministic script bots (#9) and, later,
 * the Haiku-4.5 LLM agent (#11). Depends on @bota/core and @bota/sdk.
 */
import { PROTOCOL_VERSION } from '@bota/core';

export * from './bots/index.js';
export * from './llm/prompt.js';
export * from './llm/agent.js';
export * from './cli.js';

/** Protocol versions the reference agents build on. */
export const AGENTS_PROTOCOL_VERSION = { core: PROTOCOL_VERSION, sdk: PROTOCOL_VERSION } as const;
