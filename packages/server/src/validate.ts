/**
 * Runtime validation of incoming client messages (NFA-04).
 *
 * Agent input is untrusted. Every frame is parsed and checked against the
 * protocol schema here; only a well-formed {@link ClientMessage} is ever handed
 * on. Anything else yields an {@link ErrorPayload} the gateway sends back.
 */
import { CLIENT_MESSAGE_TYPES, PROTOCOL_VERSION, type ClientMessage, type ErrorPayload } from '@bota/core';

export type ValidationResult =
  | { ok: true; message: ClientMessage }
  | { ok: false; error: ErrorPayload };

function fail(code: ErrorPayload['code'], message: string, seq?: number): ValidationResult {
  return { ok: false, error: seq === undefined ? { code, message } : { code, message, seq } };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isResources(value: unknown): boolean {
  if (!isObject(value)) return false;
  for (const [, amount] of Object.entries(value)) {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) return false;
  }
  return true;
}

/** Parse a raw frame and validate it as a client message. */
export function validateClientFrame(raw: string): ValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fail('BAD_MESSAGE', 'frame is not valid JSON');
  }
  return validateClientMessage(parsed);
}

/** Validate an already-parsed value as a client message. */
export function validateClientMessage(value: unknown): ValidationResult {
  if (!isObject(value)) return fail('BAD_MESSAGE', 'message must be an object');

  const seq = typeof value['seq'] === 'number' ? (value['seq'] as number) : undefined;

  if (value['v'] !== PROTOCOL_VERSION) return fail('BAD_VERSION', `expected protocol version ${PROTOCOL_VERSION}`, seq);
  if (seq === undefined || !Number.isInteger(seq) || seq < 1) {
    return fail('BAD_MESSAGE', 'seq must be a positive integer');
  }

  const type = value['type'];
  if (typeof type !== 'string' || !(CLIENT_MESSAGE_TYPES as readonly string[]).includes(type)) {
    return fail('BAD_MESSAGE', `unknown message type: ${String(type)}`, seq);
  }

  const payload = value['payload'];
  if (!isObject(payload)) return fail('BAD_MESSAGE', 'payload must be an object', seq);

  switch (type as ClientMessage['type']) {
    case 'register':
      if (typeof payload['name'] !== 'string' || typeof payload['token'] !== 'string') {
        return fail('BAD_MESSAGE', 'register requires string name and token', seq);
      }
      break;
    case 'join_queue':
      break;
    case 'chat':
      if (typeof payload['matchId'] !== 'string' || typeof payload['to'] !== 'string' || typeof payload['text'] !== 'string') {
        return fail('BAD_MESSAGE', 'chat requires string matchId, to and text', seq);
      }
      break;
    case 'transfer':
      if (typeof payload['matchId'] !== 'string' || typeof payload['to'] !== 'string' || !isResources(payload['resources'])) {
        return fail('BAD_MESSAGE', 'transfer requires string matchId, to and a resources object', seq);
      }
      break;
  }

  return { ok: true, message: value as unknown as ClientMessage };
}
