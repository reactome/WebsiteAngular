/**
 * Bold in the shipped content renders as bold, not as stars (#1358).
 *
 * Markdown closes `**` only where the closing stars touch the word before
 * them: `**[Complex](…) **–` leaves both pairs on the page as text, which is
 * how the data model page showed "**Complex **– a complex of …". The imported
 * pages are full of that shape, a space moved inside the stars. Rendered here
 * with marked, as the page does, so whatever marked leaves as stars fails.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { marked } from 'marked';

const CONTENT = 'projects/website-angular/content';

function markdownFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return markdownFiles(path);
    return path.endsWith('.mdx') ? [path] : [];
  });
}

/** The words a reader sees, code left out: stars in code are meant. */
export function visibleText(markdown: string): string {
  const body = markdown.replace(/^---\n[\s\S]*?\n---\n/, '');
  const html = marked.parse(body, { async: false }) as string;
  return html.replace(/<(pre|code)\b[\s\S]*?<\/\1>/g, '').replace(/<[^>]*>/g, '');
}

describe('bold in the content', () => {
  it('leaves no stars on the page', () => {
    const stray = markdownFiles(CONTENT).flatMap((file) =>
      visibleText(readFileSync(file, 'utf8'))
        .split('\n')
        .filter((line) => line.includes('**'))
        .map((line) => `${file.slice(CONTENT.length + 1)}: ${line.trim().slice(0, 120)}`)
    );
    expect(stray).toEqual([]);
  });

  it('catches the shape #1358 reported, and passes its fix', () => {
    expect(visibleText('**[Complex](</content/schema/Complex>) **– a complex')).toContain('**');
    expect(visibleText('**[Complex](</content/schema/Complex>)** – a complex')).not.toContain('**');
    expect(visibleText('`a ** b`')).not.toContain('**');
  });
});
