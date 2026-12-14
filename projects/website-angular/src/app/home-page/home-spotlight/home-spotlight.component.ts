import { NavOptionsService } from '../../../services/nav-options.service';
import { Component, inject, OnInit, signal } from '@angular/core';
import { RouterModule } from '@angular/router';
import { Article, ArticleIndexItem } from '../../../types/article';
import { ContentService } from '../../../services/content.service';
import formatDate from '../../../utils/formatDate';
import { marked } from 'marked';
import stripFirstH from '../../../utils/stripFirstH';
import truncateHtml from '../../../utils/truncateHtml';
import rewriteContentUrls from '../../../utils/rewriteContentUrls';
import { StateMessageComponent } from '../../shared/state-message/state-message.component';
import { articleIndexItem } from '../../../utils/articleIndexItem';

/** How many words of a spotlight's opening the home page shows. */
export const SPOTLIGHT_WORDS = 35;

/**
 * A spotlight's opening, from its rendered HTML: its heading dropped, cut to
 * SPOTLIGHT_WORDS words, and ending in "..." only when words were left out.
 */
export function spotlightOpening(html: string): string {
  return truncateHtml(stripFirstH(html), SPOTLIGHT_WORDS);
}

/**
 * What the home page shows of a spotlight: its short form whole, when the
 * curators wrote one (#1365), or else its opening, cut as spotlightOpening
 * cuts it, from the article or, failing that, the index's excerpt.
 */
export function spotlightText(
  article: Pick<Article, 'body' | 'summary'> | null,
  excerpt: string | undefined
): { markdown: string; whole: boolean } {
  if (article?.summary) return { markdown: article.summary, whole: true };
  return { markdown: article?.body || excerpt || '', whole: false };
}

@Component({
  selector: 'app-home-spotlight',
  standalone: true,
  imports: [RouterModule, StateMessageComponent],
  templateUrl: './home-spotlight.component.html',
  styleUrl: './home-spotlight.component.scss',
})
export class HomeSpotlightComponent implements OnInit {
  contentService = inject(ContentService);

  /**
   * The newest spotlight; null while loading and when there is none. It used
   * to start as a blank placeholder dated today, so a list that failed or came
   * back empty showed that placeholder with a "Learn More" link to nothing.
   */
  readonly spotlight = signal<ArticleIndexItem | null>(null);
  readonly loading = signal(true);
  readonly failed = signal(false);
  readonly renderedContent = signal('');
  /** Shared, loaded once by NavOptionsService (a signal, so it renders when it arrives). */
  readonly navOptions = inject(NavOptionsService).navOptions;

  ngOnInit() {
    this.loadSpotLightArticle();
  }

  /** Reads the newest spotlight, again in place when the reader presses Try again. */
  loadSpotLightArticle() {
    this.loading.set(true);
    this.failed.set(false);
    this.contentService.getLatestArticles('content/reactome-research-spotlight', 1).subscribe({
      next: ([item]) => {
        this.loading.set(false);
        if (!item) return;
        this.spotlight.set(articleIndexItem(item));

        // The article's short form, or its opening, or, when the article is
        // missing or could not be loaded, the index's own excerpt of it: the
        // title and the link to the article are already shown either way.
        const show = (article: Article | null) =>
          // Callback kept synchronous: an async one hands a promise to code
          // that ignores it, so any rejection in here would vanish.
          void (async () => {
            const { markdown, whole } = spotlightText(article, item.excerpt);
            const html = rewriteContentUrls(await marked(markdown));
            this.renderedContent.set(whole ? html : spotlightOpening(html));
          })().catch((error) => console.error('Could not render spotlight', error));
        this.contentService.getArticle('content/reactome-research-spotlight', item.slug).subscribe({
          next: (article) => show(article),
          error: () => show(null),
        });
      },
      error: (err) => {
        console.error('Error loading articles:', err);
        this.failed.set(true);
        this.loading.set(false);
      },
    });
  }

  formatD(date: Date): string {
    return formatDate(date);
  }
}
