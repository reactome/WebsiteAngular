// @vitest-environment node
//
// The scan finds a content API call however its URL reaches it in the file.
import path from 'node:path';
import { expect, it } from 'vitest';
import { scanCalls } from './scan.ts';

it('follows a URL set in the constructor, or declared bare and set after, and leaves other calls alone', () => {
  const calls = scanCalls(path.join(import.meta.dirname, 'fixtures', 'scan'));
  expect(calls.map((c) => [c.method, c.http, c.readAs])).toEqual([
    ['details', 'POST', 'number[]'],
    ['species', 'GET', 'string[]'],
  ]);
});
