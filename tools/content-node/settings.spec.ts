// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { positiveInteger } from './settings.ts';

describe('positiveInteger, for a setting that is a limit', () => {
  afterEach(() => {
    delete process.env['TEST_LIMIT'];
  });

  it('reads a positive whole number', () => {
    process.env['TEST_LIMIT'] = '30000';
    expect(positiveInteger('TEST_LIMIT', 5)).toBe(30_000);
  });

  it.each([undefined, '', '0', '-4', '2.5', 'ten', ' '])(
    'keeps the default for %j, never 0, which would turn a limit off',
    (value) => {
      if (value !== undefined) process.env['TEST_LIMIT'] = value;
      expect(positiveInteger('TEST_LIMIT', 5)).toBe(5);
    }
  );
});
