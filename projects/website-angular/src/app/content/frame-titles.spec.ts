/**
 * Every frame in the shipped content has a title (spec 038, T013; WCAG 4.1.2,
 * axe's `frame-title`).
 *
 * A screen reader announces a frame by its title; without one it says only
 * "frame". The accessibility check sees the frames on the pages it visits, one
 * of each kind; the statistics page's two were on a page it does not visit, so
 * every content page's frames are read here.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const CONTENT = 'projects/website-angular/content';

function markdownFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return markdownFiles(path);
    return path.endsWith('.mdx') ? [path] : [];
  });
}

/** The frames in a page's source with no title, or an empty one. */
export function untitledFrames(source: string): string[] {
  return (source.match(/<iframe\b[^>]*>/gi) ?? []).filter(
    (tag) => !/\stitle\s*=\s*("\s*[^"\s][^"]*"|'\s*[^'\s][^']*')/i.test(tag)
  );
}

describe('frames in the content', () => {
  it('all have a title', () => {
    const untitled = markdownFiles(CONTENT).flatMap((file) =>
      untitledFrames(readFileSync(file, 'utf8')).map(
        (tag) => `${file.slice(CONTENT.length + 1)}: ${tag.slice(0, 100)}`
      )
    );
    expect(untitled).toEqual([]);
  });

  it('tells a titled frame from an untitled one', () => {
    expect(untitledFrames('<iframe src="a"></iframe>')).toHaveLength(1);
    expect(untitledFrames('<iframe title="" src="a"></iframe>')).toHaveLength(1);
    expect(untitledFrames('<iframe data-title="x" src="a"></iframe>')).toHaveLength(1);
    expect(untitledFrames('<iframe title="Statistics" src="a"></iframe>')).toEqual([]);
    expect(untitledFrames("<IFRAME src='a' title='Statistics'>")).toEqual([]);
  });
});
