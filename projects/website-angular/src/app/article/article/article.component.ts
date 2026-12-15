import { ChangeDetectorRef, Component, DestroyRef, inject, OnInit } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { Subscription } from 'rxjs';
import { ActivatedRoute, RouterLink } from '@angular/router';

import { ContentService } from '../../../services/content.service';
import { pageDescription } from '../../../utils/page-description';
import { PageHead } from '../../../utils/page-head';
import { defaultCard } from '../../../utils/site-text';
import { articleLd } from '../../../utils/structured-data';
import { pageTitle } from '../../../utils/page-title';
import { Article } from '../../../types/article';
import formatDate from '../../../utils/formatDate';
import { PageLayoutComponent } from '../../page-layout/page-layout.component';
import { StateMessageComponent } from '../../shared/state-message/state-message.component';
import { classifySiteFailure, type FailureClass } from '../../../utils/failure';
import { marked } from 'marked';
import addImageSizes from '../../../utils/addImageSizes';
import renderContentBody from '../../../utils/renderContentBody';
import rewriteContentUrls from '../../../utils/rewriteContentUrls';
import { StatsService } from '../../../services/stats.service';
import { applyRelease, needsRelease, releaseWithin } from '../../page/release-placeholder';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { IS_CURATOR } from '../../../../../pathway-browser/src/environments/environment';

@Component({
  selector: 'app-article',
  imports: [PageLayoutComponent, StateMessageComponent, RouterLink],
  templateUrl: './article.component.html',
  styleUrl: './article.component.scss',
})
export class ArticleComponent implements OnInit {
  article: Article | null = null;
  renderedContent: SafeHtml = '';
  loading = true;
  notFound = false;
  /** Why the article could not be shown, if it could not. */
  failure: FailureClass | undefined;
  /** Where the article was looked for: 'about/news' or the spotlights. */
  private path = '';
  private slug = '';
  /** The article being fetched, and how many have been asked for, so a late answer is dropped. */
  private request: Subscription | undefined;
  private asked = 0;
  private destroyRef = inject(DestroyRef);

  private route = inject(ActivatedRoute);
  private contentService = inject(ContentService);
  private sanitizer = inject(DomSanitizer);
  private stats = inject(StatsService);
  // The app is zoneless and these are plain fields, not signals, so nothing
  // notices them changing inside an HTTP callback -- and `await marked(...)`
  // resumes in a microtask, further detached from anything Angular watches.
  // Without this the page stays on "Loading article..." with the data already
  // in hand.
  private cdr = inject(ChangeDetectorRef);

  private head = inject(PageHead);

  /** The section an article belongs to, second in its title. */
  private section(path: string): string {
    return path === 'about/news' ? 'News' : 'Research Spotlight';
  }

  ngOnInit() {
    // Each article's address, as it changes: choosing another article in the
    // sidebar keeps this page and changes only the slug. Read once, the slug
    // stayed the first article's, so its text was shown under every other
    // article's address (#1364, #1366).
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const slug = params.get('slug');
      const segments = this.route.snapshot.url.map((s) => s.path);
      if (!slug) return;
      if (segments.includes('about')) this.loadArticle('about/news', slug);
      else if (segments.includes('content'))
        this.loadArticle('content/reactome-research-spotlight', slug);
    });
  }

  loadArticle(path: string, slug: string) {
    // An answer for an article no longer asked for is dropped: a reader
    // choosing quickly could otherwise be shown the slower one.
    this.request?.unsubscribe();
    const asked = ++this.asked;
    this.loading = true;
    this.notFound = false;
    this.failure = undefined;
    this.article = null;
    this.path = path;
    this.slug = slug;

    this.request = this.contentService.getArticle(path, slug).subscribe({
      next: (article) => {
        if (article) {
          const description = pageDescription({ description: article.description }, article.body);
          this.head.set({
            title: pageTitle(article.title, this.section(path)),
            description,
            // An article, by its byline or Reactome (T019), as the server has it.
            describe: ({ origin, canonical }) =>
              articleLd(origin, {
                title: article.title,
                description,
                date: article.published,
                author: article.author,
                url: canonical ?? origin + '/' + path,
                image: defaultCard(origin).url,
              }),
          });
        }
        if (!article) {
          this.notFound = true;
          this.loading = false;
          this.head.notFound(pageTitle('Not found', this.section(path)));
          this.cdr.markForCheck();
          return;
        }
        // Callback kept synchronous: an async one hands a promise to code
        // that ignores it, so any rejection in here would vanish.
        void (async () => {
          let html = await marked(article.body || '');
          // The same URL handling as the content pages (see rewriteContentUrls).
          if (needsRelease(html)) {
            const release = await releaseWithin(this.stats.getVersion(), { skip: IS_CURATOR });
            if (release) html = applyRelease(html, release);
          }
          html = rewriteContentUrls(html);
          // Same reservation as the content pages. An article carries at most
          // four images where a userguide page carries 114, so nobody is thrown
          // thousands of pixels off here -- but the text still moves under a
          // reader while the images arrive, and the sizes are already staged.
          // Another article was chosen while this one was drawn.
          if (asked !== this.asked) return;
          const renderedContent = addImageSizes(renderContentBody(html), article.imageSizes);
          this.renderedContent = this.sanitizer.bypassSecurityTrustHtml(renderedContent);

          this.article = { ...article, body: renderedContent };

          this.loading = false;
          this.cdr.markForCheck();
        })().catch((error: unknown) => {
          console.error('Could not render article', error);
          // The article arrived and could not be drawn: nothing to wait out.
          this.failure = 'failed';
          this.loading = false;
          this.cdr.markForCheck();
        });
      },
      error: (err: unknown) => {
        this.failure = classifySiteFailure(err);
        this.loading = false;
        console.error('Error loading article:', err);
        this.cdr.markForCheck();
      },
    });
  }

  /** Asks for the article again, in place, when the reader presses Try again. */
  retry() {
    this.loadArticle(this.path, this.slug);
  }

  /** The list the article would be in, for a reader whose article is not there. */
  listLink(): string {
    return '/' + this.path;
  }

  listName(): string {
    return this.path === 'about/news' ? 'news' : 'research spotlights';
  }

  formatD(date: Date): string {
    return formatDate(date);
  }
}
