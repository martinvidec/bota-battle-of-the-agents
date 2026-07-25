import { describe, expect, it } from 'vitest';
import { CORE_PROTOCOL_VERSION } from '../src/index';

describe('scaffold', () => {
  it('exposes the protocol version placeholder', () => {
    expect(CORE_PROTOCOL_VERSION).toBe(0);
  });
});
