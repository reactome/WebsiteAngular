export interface SiteSearchIndexItem {
  id: number;
  title: string;
  category: string;
  url: string;
  body: string;
  excerpt: string;
  date?: string;
  /**
   * What the page's head describes it with (specs/038 T016): its `description`
   * frontmatter, else its first paragraph, as plain text cut at a word.
   */
  description?: string;
  /** Its byline, as written: an article's structured description names it (T019). */
  author?: string;
}
