import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { nextArticleNumber, numberedArticles, reusedNumbers } from './article-numbers';

const CONTENT = path.resolve(__dirname, '../../content');

describe('article numbers, in a small content tree', () => {
  const made: string[] = [];
  afterEach(() => {
    for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  function tree(files: Record<string, string[]>): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'article-numbers-'));
    made.push(root);
    for (const [folder, names] of Object.entries(files)) {
      fs.mkdirSync(path.join(root, folder), { recursive: true });
      for (const name of names) fs.writeFileSync(path.join(root, folder, name), '');
    }
    return root;
  }

  it('takes one more than the highest number in news and spotlights together', () => {
    const root = tree({
      'about/news': ['7-a.mdx', '12-b.mdx'],
      'content/reactome-research-spotlight': ['20-c.mdx', '9-d.md'],
    });
    expect(nextArticleNumber(root)).toBe(21);
  });

  it('ignores files with no number, other file types and other folders', () => {
    const root = tree({
      'about/news': ['index.json', 'notes.txt', '5-a.mdx'],
      'documentation/faq': ['99-a-question.mdx'],
    });
    expect(numberedArticles(root).map((a) => a.number)).toEqual([5]);
    expect(nextArticleNumber(root)).toBe(6);
  });

  it('starts at 1 when there are no numbered articles', () => {
    expect(nextArticleNumber(tree({ 'about/news': [] }))).toBe(1);
  });

  it('finds a number used by a news story and a spotlight', () => {
    const root = tree({
      'about/news': ['300-version-99-released.mdx'],
      'content/reactome-research-spotlight': ['300-a-spotlight.mdx'],
    });
    expect([...reusedNumbers(root)]).toEqual([
      [
        300,
        [
          'about/news/300-version-99-released.mdx',
          'content/reactome-research-spotlight/300-a-spotlight.mdx',
        ],
      ],
    ]);
  });
});

describe('the authored content', () => {
  it('has no number used by two articles', () => {
    expect(Object.fromEntries(reusedNumbers(CONTENT))).toEqual({});
  });

  it('gives the next article a number above every existing one', () => {
    const highest = Math.max(...numberedArticles(CONTENT).map((a) => a.number));
    expect(nextArticleNumber(CONTENT)).toBe(highest + 1);
  });
});
