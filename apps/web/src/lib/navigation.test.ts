import { describe, expect, it } from 'vitest';
import { safeNext } from './navigation';

describe('safeNext', () => {
  it('keeps paths on this site', () => {
    expect(safeNext('/documents/5?tab=files')).toBe('/documents/5?tab=files');
  });
  it('refuses other sites and odd values', () => {
    for (const bad of [
      null,
      '',
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      'javascript:alert(1)',
    ]) {
      expect(safeNext(bad)).toBe('/documents');
    }
  });
});
