/**
 * Article numbers: the number at the start of a news or spotlight file name.
 *
 * News stories and research spotlights share one numbering (the `add-article`
 * skill): the next article is one more than the highest number in both folders
 * together. Picking it by hand gave the V99 news story the number a spotlight
 * already had, and nothing noticed. A number names one article, and an existing
 * file is never renumbered: its address is in people's bookmarks.
 *
 *   npm run next-article-number     prints the number the next article takes
 */
import * as fs from 'fs';
import * as path from 'path';

/** The folders that share one numbering, relative to the content folder. */
export const NUMBERED_FOLDERS = ['about/news', 'content/reactome-research-spotlight'];

export interface NumberedArticle {
  number: number;
  /** Relative to the content folder, for example `about/news/299-version-98-released.mdx`. */
  file: string;
}

/** Every numbered article file in the shared folders. */
export function numberedArticles(content: string): NumberedArticle[] {
  return NUMBERED_FOLDERS.flatMap((folder) => {
    const dir = path.join(content, folder);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).flatMap((name) => {
      const number = /^(\d+)-.*\.mdx?$/.exec(name)?.[1];
      return number ? [{ number: Number(number), file: `${folder}/${name}` }] : [];
    });
  });
}

/** One more than the highest number in the shared folders. */
export function nextArticleNumber(content: string): number {
  const numbers = numberedArticles(content).map((article) => article.number);
  return (numbers.length ? Math.max(...numbers) : 0) + 1;
}

/** The numbers more than one article uses, each with its files. */
export function reusedNumbers(content: string): Map<number, string[]> {
  const byNumber = new Map<number, string[]>();
  for (const { number, file } of numberedArticles(content)) {
    byNumber.set(number, [...(byNumber.get(number) ?? []), file]);
  }
  return new Map([...byNumber].filter(([, files]) => files.length > 1));
}

function main() {
  const content = path.resolve(__dirname, '../../content');
  for (const [number, files] of reusedNumbers(content)) {
    console.error(`number ${number} is used by more than one article: ${files.join(', ')}`);
  }
  console.log(nextArticleNumber(content));
}

if (require.main === module) main();
