import { ChangeDetectorRef, Component, inject, OnInit } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';

import { ContentService } from '../../../services/content.service';
import { Title } from '@angular/platform-browser';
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

  private title = inject(Title);

  /** The section an article belongs to, second in its title. */
  private section(path: string): string {
    return path === 'about/news' ? 'News' : 'Research Spotlight';
  }

  ngOnInit() {
    const slug = this.route.snapshot.paramMap.get('slug');
    if (slug) {
      this.route.url.subscribe((segments) => {
        // Build the path from URL segments (e.g., about/userguide/pathway-browser)
        const path_segments = segments.map((s) => s.path);

        if (path_segments.length > 0) {
          if (path_segments.includes('about')) {
            this.loadArticle('about/news', slug);
          } else if (path_segments.includes('content')) {
            this.loadArticle('content/reactome-research-spotlight', slug);
          }
        }
      });
    }
  }

  loadArticle(path: string, slug: string) {
    this.loading = true;
    this.notFound = false;
    this.failure = undefined;
    this.article = null;
    this.path = path;
    this.slug = slug;

    this.contentService.getArticle(path, slug).subscribe({
      next: (article) => {
        if (article) this.title.setTitle(pageTitle(article.title, this.section(path)));
        if (!article) {
          this.notFound = true;
          this.loading = false;
          this.title.setTitle(pageTitle('Not found', this.section(path)));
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
