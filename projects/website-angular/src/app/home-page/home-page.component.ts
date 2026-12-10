import { DOCUMENT } from '@angular/common';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  signal,
} from '@angular/core';
import { SearchBarComponent } from '../search/search-bar/search-bar.component';
import { HomeSpotlightComponent } from './home-spotlight/home-spotlight.component';
import { HomeWhyReactomeComponent } from './home-why-reactome/home-why-reactome.component';
import { HomeLatestNewsComponent } from './home-latest-news/home-latest-news.component';
import { HomeStatsComponent } from './home-stats/home-stats.component';
import { HomeHelpComponent } from './home-help/home-help.component';
import { HomeApiDataComponent } from './home-api-data/home-api-data.component';
import { HomeRelatedComponent } from './home-related/home-related.component';
import { TileComponent } from '../reactome-components/tile/tile.component';
import { HomeShortcutsComponent } from './home-shortcuts/home-shortcuts.component';
import { OrcidOutcomeComponent } from '../content/detail/person-detail/orcid/orcid-outcome.component';
import { CuratorHomeShortcutsComponent } from './curator-home-shortcuts/curator-home-shortcuts.component';
import { NavOptionsService } from '../../services/nav-options.service';
import { IS_CURATOR } from '../../../../pathway-browser/src/environments/environment';
import { ContentService } from '../../services/content.service';
import { RouterLink } from '@angular/router';
import { MatIcon } from '@angular/material/icon';
import { HomeCarouselComponent } from './home-carousel/home-carousel.component';
import { picturesOf, slidesWith, type Slide } from './home-carousel/slides';

@Component({
  selector: 'app-home-page',
  standalone: true,
  imports: [
    OrcidOutcomeComponent,
    RouterLink,
    HomeCarouselComponent,
    MatIcon,
    SearchBarComponent,
    HomeSpotlightComponent,
    HomeWhyReactomeComponent,
    HomeLatestNewsComponent,
    HomeStatsComponent,
    HomeHelpComponent,
    HomeApiDataComponent,
    HomeRelatedComponent,
    TileComponent,
    HomeShortcutsComponent,
    CuratorHomeShortcutsComponent,
  ],
  templateUrl: './home-page.component.html',
  styleUrl: './home-page.component.scss',
  host: {
    '[class.curator]': 'isCurator',
  },
})
export class HomePageComponent {
  readonly isCurator = IS_CURATOR;
  readonly navOptions = inject(NavOptionsService).navOptions;
  /** Derived from navOptions; recomputes when the JSON resolves. */
  readonly pathwayBrowserLink = computed(
    () => this.navOptions()['tools']?.dropdownLinks?.['pathway-browser']?.link || '/PathwayBrowser'
  );
  /**
   * The newest release's featured pathway, for the hero: the first pathway its
   * announcement links to (V98's opens with Developmental Cell Lineages of the
   * Endocrine Pancreas), drawn by the content service's image export. From the
   * news, so it follows each release with nothing to update here; none, and the
   * hero is the search alone.
   */
  readonly featured = signal<Slide | null>(null);
  /**
   * The hero's carousel: the featured pathway, then the pathways' illustrations.
   * Null until the news has answered, so the featured pathway is the first
   * slide from the start; the panel holds its place meanwhile.
   */
  private readonly newsRead = signal(false);
  readonly slides = computed(() => (this.newsRead() ? slidesWith(this.featured()) : null));

  constructor() {
    if (IS_CURATOR) return;
    this.drawBackground();
    inject(ContentService)
      .getLatestArticles('about/news', 10)
      .subscribe({
        next: (articles) => {
          for (const article of articles) {
            const release = releaseOf(article.title);
            if (!release) continue;
            this.featured.set(featuredIn(article.excerpt ?? '', release));
            break;
          }
          this.newsRead.set(true);
        },
        // The hero stands without it: the illustrations alone.
        error: () => this.newsRead.set(true),
      });
  }

  /**
   * The Voronoi layout behind the whole page, the footer too (1 Dec 2026): the
   * page's body draws it while the homepage is open (styles.scss, `home-voronoi`),
   * from the hero's top, where the hero draws it too, in white on the teal. The
   * hero's top is wherever the navigation ends, so it is measured, and again
   * whenever the page changes size.
   */
  private drawBackground() {
    const body = inject(DOCUMENT).body;
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    body.classList.add('home-voronoi');
    let observer: ResizeObserver | undefined;
    afterNextRender(() => {
      const band = host.querySelector('.home-hero-band');
      if (!band || typeof ResizeObserver !== 'function') return;
      const measure = () => {
        const top = band.getBoundingClientRect().top - body.getBoundingClientRect().top;
        body.style.setProperty('--home-voronoi-top', `${Math.round(top)}px`);
      };
      observer = new ResizeObserver(measure);
      observer.observe(body);
      measure();
    });
    inject(DestroyRef).onDestroy(() => {
      observer?.disconnect();
      body.classList.remove('home-voronoi');
      body.style.removeProperty('--home-voronoi-top');
    });
  }

  /** Searches to try, each opening the results the search box would: a gene, a topic, a pathway's id. */
  // What readers search for, by kind (outreach, 24 Nov 2026): a UniProt
  // accession, a gene symbol, a pathway's name, a compound -- not a Reactome id,
  // which a newcomer does not have yet.
  readonly examples = ['P04637', 'BRCA1', 'Signaling by EGFR', 'glucose'];
}

/** "V97 Released", "Version 98 Released": the release a headline announces, or null. */
function releaseOf(title: string): string | null {
  const number = /^\s*(?:V|Version\s+)(\d+)\b/i.exec(title)?.[1];
  return number ? `V${number}` : null;
}

/** The first pathway an announcement links to, `[name](</PathwayBrowser/#R-HSA-n>)` or `#n`. */
function featuredIn(markdown: string, release: string): Slide | null {
  const link = /\[([^\]]+)\]\(<?\/PathwayBrowser\/#(?:R-HSA-)?(\d+)>?\)/.exec(markdown);
  if (!link?.[1] || !link[2]) return null;
  const stId = `R-HSA-${link[2]}`;
  return {
    release,
    name: link[1].trim(),
    stId,
    ...picturesOf(stId),
  };
}
