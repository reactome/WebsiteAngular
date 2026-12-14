import { describe, expect, it } from 'vitest';
import shortVersion from './shortVersion';

describe('shortVersion', () => {
  it('returns the text of the short-version block, links and all', () => {
    const body =
      '## Title\n\nLong form.\n\n<!-- short-version\nShort form with a [link](<https://doi.org/10.1/x>).\n\nSecond paragraph.\n-->\n';
    expect(shortVersion(body)).toBe(
      'Short form with a [link](<https://doi.org/10.1/x>).\n\nSecond paragraph.'
    );
  });

  it('is null when the article has no short version', () => {
    expect(shortVersion('## Title\n\nLong form only.\n')).toBeNull();
  });

  it('is null when the block is empty', () => {
    expect(shortVersion('Long.\n\n<!-- short-version\n\n-->\n')).toBeNull();
  });

  it('ignores other HTML comments', () => {
    expect(shortVersion('Long.\n\n<!-- a note -->\n')).toBeNull();
  });
});
