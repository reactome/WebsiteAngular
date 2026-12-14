import { NavOptionsService } from '../../../services/nav-options.service';
import { Component, inject, OnInit, signal } from '@angular/core';
import { RouterModule } from '@angular/router';
import { ArticleIndexItem } from '../../../types/article';
import { ContentService } from '../../../services/content.service';
import formatDate from '../../../utils/formatDate';
import { marked } from 'marked';
import stripFirstH from '../../../utils/stripFirstH';
import truncateHtml from '../../../utils/truncateHtml';
import shortVersion from '../../../utils/shortVersion';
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

        // The full article for its opening, or, when that is missing or could
        // not be loaded, the index's own excerpt of it: the title and the link
        // to the article are already shown either way.
        const show = (markdown: string) =>
          // Callback kept synchronous: an async one hands a promise to code
          // that ignores it, so any rejection in here would vanish.
          void (async () => {
            // The short version in full when the article carries one,
            // otherwise the opening of the long form.
            const short = shortVersion(markdown);
            const html = rewriteContentUrls(await marked(short ?? markdown));
            this.renderedContent.set(short ? html : spotlightOpening(html));
          })().catch((error) => console.error('Could not render spotlight', error));
        this.contentService.getArticle('content/reactome-research-spotlight', item.slug).subscribe({
          next: (article) => show(article?.body || item.excerpt || ''),
          error: () => show(item.excerpt || ''),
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
