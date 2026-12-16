import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';

/**
 * The User Guide's Disease page (#1429). Its screenshots used to be the old
 * Pathway Browser's, under long opaque names with no alternative text; they
 * were replaced by named screenshots of the current browser.
 */
const PAGE = path.resolve(__dirname, '../../content/documentation/userguide/diseases.mdx');
const FOLDER = path.resolve(__dirname, '../../public/uploads/documentation/userguide/diseases');

const images = () =>
  [...fs.readFileSync(PAGE, 'utf8').matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g)].map(
    ([, alt, src]) => ({
      alt,
      src,
    })
  );

describe('the Disease page of the User Guide', () => {
  it('shows only its own named screenshots, each described', () => {
    expect(images().length).toBeGreaterThan(0);
    for (const { alt, src } of images()) {
      expect(src).toMatch(
        /^\/uploads\/documentation\/userguide\/diseases\/diseases-\d\d-[a-z0-9-]+\.png$/
      );
      expect(alt.length, src).toBeGreaterThan(20);
    }
  });

  it('keeps no screenshot it does not show', () => {
    const shown = new Set(images().map(({ src }) => path.basename(src)));
    expect(fs.readdirSync(FOLDER).filter((file) => !shown.has(file))).toEqual([]);
  });
});
