import { Injectable, DOCUMENT, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Observable, map, catchError, of, throwError } from 'rxjs';
import { Article, ArticleIndexItem, FaqIndex } from '../types/article';
import articleExcerpt from '../utils/articleExcerpt';

/**
 * Whether a failed content request means "there is no such page".
 *
 * The site is served with an SPA fallback, so a request for a content file that
 * does not exist does not 404 -- it returns index.html with status 200, and
 * HttpClient then fails parsing that HTML as JSON. A server without the
 * fallback answers 404. Both mean the same thing, and neither is worth showing
 * the reader an error about.
 */
function isMissingContent(error: unknown): boolean {
  if (!(error instanceof HttpErrorResponse)) return false;
  return error.status === 404 || error.status === 200;
}

export interface PageContent {
  title: string;
  description?: string;
  category?: string;
  image?: string;
  body: string;

  /**
   * Every image this page shows, and the space it needs, measured when the
   * content was staged.
   *
   * Optional because a page without images has none, and because a
   * `content-dist` built before this existed simply will not carry it -- the
   * renderer leaves images alone rather than failing.
   */
  imageSizes?: Record<string, [number, number]>;
}

/** A staged content file's JSON: an object of its frontmatter fields and body. */
function isFrontmatter(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Staged image sizes: present when the content had images to measure. */
function isImageSizes(value: unknown): value is Record<string, [number, number]> {
  return isFrontmatter(value);
}

/**
 * Content files keep their names when they are edited, so the browser is told to
 * check with the server rather than trust a copy it saved (a 304 when nothing
 * changed). Without this, a page served as cacheable stayed old in browsers that
 * had seen it, and a hard reload does not refetch what the page's code asks for.
 */
const REVALIDATE = { cache: 'no-cache' } as const;

@Injectable({
  providedIn: 'root',
})
export class ContentService {
  private http = inject(HttpClient);
  private document = inject<Document>(DOCUMENT);

  private readonly contentBasePath: string;

  constructor() {
    this.contentBasePath = new URL('content/', this.document.baseURI).toString().replace(/\/$/, '');
  }

  //Get any page by type and slug
  getPage(pageType: string, slug: string): Observable<PageContent | null> {
    // Content is authored as .mdx and compiled to JSON at build time by
    // scripts/stage-content.ts. Frontmatter is already parsed server-side, so
    // the browser just consumes structured data -- no raw markdown fetch, and
    // nothing for vite to mistake for JSX source.
    return this.http
      .get<unknown>(`${this.contentBasePath}/${pageType}/${slug}.json`, REVALIDATE)
      .pipe(
        map((frontmatter) => {
          // Not every 200 carries a content file: the SPA fallback answers an
          // unknown path with index.html, which can reach here as a string
          // rather than as a parse failure. Anything that is not a frontmatter
          // object means there is no such page.
          if (!isFrontmatter(frontmatter)) {
            return null;
          }
          return {
            title: (frontmatter['title'] as string) || '',
            description: frontmatter['description'] as string,
            category: frontmatter['category'] as string,
            image: frontmatter['image'] as string,
            body: (frontmatter['body'] as string) || '',
            // Named explicitly, like everything else here. This mapping lists
            // the fields it wants, so a field added to the staged JSON reaches
            // nothing until it is named -- which is how the image sizes came to
            // be measured, shipped, and then silently dropped one layer before
            // the renderer that needed them.
            ...(isImageSizes(frontmatter['imageSizes']) && {
              imageSizes: frontmatter['imageSizes'],
            }),
          };
        }),
        catchError((error: unknown) => {
          if (isMissingContent(error)) return of(null);
          throw error;
        })
      );
  }

  /**
   * Get article index item by slug
   */
  getArticleIndexItem(path: string, slug: string): Observable<ArticleIndexItem | null> {
    // Read as the lists read it: a news index is `{ articles: [...] }`, and
    // treating that as a list failed every lookup, so an article's breadcrumb
    // fell back to its file's name ("291 V96 Released", #1392).
    return this.getAllArticles(path).pipe(
      map((items) => items.find((i) => i.slug === slug) ?? null)
    );
  }

  /**
   * Get an article by slug
   */
  getArticle(path: string, slug: string): Observable<Article | null> {
    // See getPage(): content is compiled to JSON at build time.
    return this.http.get<unknown>(`${this.contentBasePath}/${path}/${slug}.json`, REVALIDATE).pipe(
      map((frontmatter) => {
        // As in getPage(): anything that is not a frontmatter object means
        // there is no such article.
        if (!isFrontmatter(frontmatter)) {
          return null;
        }
        const body = frontmatter['body'] as string;
        const tags =
          typeof frontmatter['tags'] === 'string'
            ? frontmatter['tags']
                .split(',')
                .map((t: string) => t.trim().replace(/^["'[]+|["'\]]+$/g, ''))
            : (frontmatter['tags'] as string[] | undefined);
        const returnArticle: Article = {
          title: (frontmatter['title'] as string) || '',
          date: new Date(frontmatter['date'] as string),
          author: frontmatter['author'] as string,
          image: frontmatter['image'] as string,
          ...(tags && { tags }),
          body: body || '',
          excerpt: articleExcerpt(body || ''),
          slug: slug,
          ...(typeof frontmatter['description'] === 'string' && {
            description: frontmatter['description'],
          }),
          ...(typeof frontmatter['date'] === 'string' && { published: frontmatter['date'] }),
          // A research spotlight's short form, for the home page (#1365).
          ...(typeof frontmatter['summary'] === 'string' &&
            frontmatter['summary'].trim() && { summary: frontmatter['summary'] }),
          ...(isImageSizes(frontmatter['imageSizes']) && {
            imageSizes: frontmatter['imageSizes'],
          }),
        };
        return returnArticle;
      }),
      // A missing article is null; a failed one reaches the page, which says
      // so rather than showing an article with nothing in it.
      catchError((error: unknown) => (isMissingContent(error) ? of(null) : throwError(() => error)))
    );
  }

  /**
   * Get all articles
   */
  getAllArticles(path: string): Observable<ArticleIndexItem[]> {
    // As scripts/generate-index.ts writes it: a folder's articles, or its tree
    type Index = ArticleIndexItem[] | { articles?: ArticleIndexItem[] } | null;
    return this.http.get<Index>(`${this.contentBasePath}/${path}/index.json`, REVALIDATE).pipe(
      map((data): ArticleIndexItem[] => {
        if (Array.isArray(data)) return data;
        if (data?.articles && Array.isArray(data.articles)) return data.articles;
        return [];
      }),
      // A missing index is an empty list; a failed one is not, and its readers
      // say so rather than claiming there is nothing to show.
      catchError((error: unknown) => (isMissingContent(error) ? of([]) : throwError(() => error)))
    );
  }

  /**
   * Get latest articles (for home page)
   */
  getLatestArticles(path: string, count: number = 3): Observable<ArticleIndexItem[]> {
    return this.getAllArticles(path).pipe(
      map((articles) => {
        return articles.slice(0, count);
      })
    );
  }

  /**
   * Get all FAQ categories
   */
  getFaqIndex(): Observable<FaqIndex> {
    // Every failure reaches the page, a missing index included: the index
    // always ships with the site, so its absence means the content did not.
    return this.http.get<FaqIndex>(
      `${this.contentBasePath}/documentation/faq/index.json`,
      REVALIDATE
    );
  }
}
