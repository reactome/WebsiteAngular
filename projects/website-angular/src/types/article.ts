export interface ArticleIndexItem {
  title: string;
  author?: string;
  date: Date;

  image?: string;
  tags?: string[];

  excerpt?: string;

  slug: string;
}

export interface Article extends ArticleIndexItem {
  /**
   * Every image this article shows, and the space it needs, measured when the
   * content was staged. Optional: an article without images has none.
   */
  imageSizes?: Record<string, [number, number]>;
  /**
   * A research spotlight's short form, in Markdown: what the home page shows,
   * whole, in place of the article's opening (#1365). Absent on most articles.
   */
  summary?: string;
  /** Its `description` frontmatter, which its head describes it by (T018). */
  description?: string;
  /** Its `date` frontmatter as written, which its structured description names (T019). */
  published?: string;
  body: string;
}

/** A FAQ question as the index lists it: the questions carry no date. */
export type FaqQuestion = Omit<ArticleIndexItem, 'date'> & { date?: Date };

/** A group of FAQ questions: a category's own, or one of its tabs. */
export interface FaqGroup {
  articles?: FaqQuestion[];
}

/**
 * The FAQ index, as `documentation/faq/index.json` is generated: categories,
 * each holding its questions directly or tabs (sub-categories) of them.
 */
export type FaqIndex = Record<string, FaqGroup & Record<string, FaqGroup | FaqQuestion[]>>;
