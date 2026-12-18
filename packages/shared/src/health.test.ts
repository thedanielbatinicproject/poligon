import { describe, expect, it } from 'vitest';
import { healthResponseSchema } from './health.js';

describe('healthResponseSchema', () => {
  it('accepts a valid payload', () => {
    expect(
      healthResponseSchema.parse({
        status: 'ok',
        version: '3.0.0',
        revision: null,
        uptimeSeconds: 1,
      }),
    ).toBeTruthy();
  });

  it('rejects a negative uptime', () => {
    expect(() =>
      healthResponseSchema.parse({
        status: 'ok',
        version: '3.0.0',
        revision: null,
        uptimeSeconds: -1,
      }),
    ).toThrow();
  });
});
