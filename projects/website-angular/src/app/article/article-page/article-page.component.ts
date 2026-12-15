import { PageHeaderComponent } from '../../reactome-components/page-header/page-header.component';
import { ChangeDetectorRef, Component, inject, OnInit } from '@angular/core';
import { PageLayoutComponent } from '../../page-layout/page-layout.component';
import { TileComponent } from '../../reactome-components/tile/tile.component';
import { ContentService } from '../../../services/content.service';
import { ArticleIndexItem } from '../../../types/article';
import formatDate from '../../../utils/formatDate';
import { MatIcon } from '@angular/material/icon';
import { ActivatedRoute, RouterLink } from '@angular/router';
import stripFirstH from '../../../utils/stripFirstH';
import levelHeadings from '../../../utils/levelHeadings';
import rewriteContentUrls from '../../../utils/rewriteContentUrls';
import { StateMessageComponent } from '../../shared/state-message/state-message.component';
import { classifySiteFailure, type FailureClass } from '../../../utils/failure';
import { articleIndexItem } from '../../../utils/articleIndexItem';

@Component({
  selector: 'app-article-page',
  imports: [
    PageHeaderComponent,
    PageLayoutComponent,
    TileComponent,
    MatIcon,
    RouterLink,
    StateMessageComponent,
  ],
  templateUrl: './article-page.component.html',
  styleUrl: './article-page.component.scss',
})
export class ArticlePageComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private contentService = inject(ContentService);
  // Plain fields assigned from an async callback: the app is zoneless, so
  // nothing notices them changing without being told.
  private cdr = inject(ChangeDetectorRef);

  pageTile: string = 'News & Updates';
  pageDescription: string =
    'Stay up to date with the latest Reactome releases, publications, and announcements.';
  articlePath: string = 'about/news';

  articles: ArticleIndexItem[] = [];
  loading = true;
  /** Why the list could not be read, if it could not. */
  failure: FailureClass | undefined;

  // Build the routerLink commands for a given article. Passing a single
  // string containing slashes (e.g. 'about/news') as one routerLink segment
  // makes Angular URL-encode the slash (-> /about%2Fnews/...), producing a
  // broken route. Splitting into separate segments routes correctly.
  articleLink(slug: string): string[] {
    return ['/', ...this.articlePath.split('/').filter(Boolean), slug];
  }

  ngOnInit() {
    this.route.url.subscribe((segments) => {
      // Build the path from URL segments (e.g., about/userguide/pathway-browser)
      const path_segments = segments.map((s) => s.path);

      if (path_segments.length > 0) {
        if (path_segments.includes('about')) {
          this.loadArticles('about/news');
          this.pageTile = 'News & Updates';
          this.pageDescription =
            'Stay up to date with the latest Reactome releases, publications, and announcements.';
          this.articlePath = 'about/news';
        } else if (path_segments.includes('content')) {
          this.loadArticles('content/reactome-research-spotlight');
          this.pageTile = 'Reactome Research Spotlights';
          this.articlePath = 'content/reactome-research-spotlight';
        }
      }
      this.cdr.markForCheck();
    });
  }

  /** Reads the list again, in place, when the reader presses Try again. */
  retry() {
    this.loadArticles(this.articlePath);
  }

  private loadArticles(path: string) {
    this.loading = true;
    this.failure = undefined;
    // Fetch all articles from TinaCMS GraphQL API
    this.contentService.getAllArticles(path).subscribe({
      next: (result) => {
        this.articles = result.map(articleIndexItem);
        // The excerpts are rendered HTML already (#951): run through Markdown
        // again, an excerpt's own text could be read as syntax.
        for (const article of this.articles) {
          // Under the card's h2 title, an excerpt's headings start at h3.
          article.excerpt = levelHeadings(
            stripFirstH(rewriteContentUrls(article.excerpt || '')),
            3
          );
        }
        this.loading = false;
        this.cdr.markForCheck();
      },
      error: (err: unknown) => {
        console.error('Error loading articles:', err);
        this.articles = [];
        this.failure = classifySiteFailure(err);
        this.loading = false;
        this.cdr.markForCheck();
      },
    });
  }

  formatD(date: Date): string {
    return formatDate(date);
  }
}
