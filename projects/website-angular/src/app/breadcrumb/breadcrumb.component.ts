import {
  Component,
  inject,
  effect,
  ChangeDetectorRef,
  DestroyRef,
  OnInit,
  input,
} from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatIcon } from '@angular/material/icon';
import { NavOptionsService } from '../../services/nav-options.service';
import { NavLink } from '../../types/link';
import { ContentService } from '../../services/content.service';
import { SearchHistoryService } from '../../services/search-history.service';
import { CONTENT_SERVICE } from '../../../../pathway-browser/src/environments/environment';
import type { PlainGraphObject } from '../../../../pathway-browser/src/app/model/graph/plain.model';
import { getProperty } from '../../../../pathway-browser/src/app/services/utils';
import type { Person } from '../../model/person.model';

// Breadcrumb entries used by this component carry an optional set of
// query params so a link can preserve query-string state (notably the
// Search crumb, which routes back to /content/query?q=...).
interface BreadcrumbEntry extends NavLink {
  queryParams?: Record<string, string>;
}

@Component({
  selector: 'app-breadcrumb',
  imports: [MatIcon, RouterLink],
  templateUrl: './breadcrumb.component.html',
  styleUrl: './breadcrumb.component.scss',
})
export class BreadcrumbComponent implements OnInit {
  private route = inject(ActivatedRoute);
  // These components build their state into plain fields from route
  // subscriptions and an effect, so Angular is not told when it changes.
  private cdr = inject(ChangeDetectorRef);
  private contentService = inject(ContentService);
  private http = inject(HttpClient);
  private searchHistory = inject(SearchHistoryService);
  readonly navOptions = inject(NavOptionsService).navOptions;

  /** The page's own name for itself, shown after Home in place of the address's crumbs. */
  readonly fixed = input<string>();

  /** Last segments seen, so the effect can rebuild once navOptions resolves. */
  private lastSegments: string[] | null = null;

  /** The page shown, so a leaf asked for by a page since left is dropped. */
  private currentPath = '';

  /** The last leaf named for a page, kept by a rebuild of the page's crumbs. */
  private leaf: BreadcrumbEntry | undefined;

  /** Set once destroyed, so a leaf still waiting for navOptions stops waiting. */
  private destroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.destroyed = true));
    effect(() => {
      if (Object.keys(this.navOptions()).length === 0) return;
      if (this.lastSegments) this.updateBreadcrumbs(this.lastSegments);
    });
  }
  breadcrumbs: BreadcrumbEntry[] = [];

  ngOnInit() {
    //Get all nav options

    this.route.url.subscribe((segments) => {
      // Build the path from URL segments (e.g., about/userguide/pathway-browser)
      const path_segments = segments.map((s) => s.path);
      this.currentPath = '/' + path_segments.join('/');

      if (path_segments.length > 0) {
        // An article's address is its list's and its file's name: the crumb
        // after the list is the article's title, not the name ("300 Single
        // Cell Multiomics…"). This read the last segment, so it matched only
        // the list itself, and every article fell through to its file's name.
        const parent = path_segments.length >= 2 ? path_segments.at(-2) : undefined;

        if (parent === 'news' || parent === 'reactome-research-spotlight') {
          const fullPath = this.currentPath;
          const slug = path_segments.at(-1) ?? '';
          this.updateBreadcrumbs(path_segments.slice(0, -1));
          this.contentService
            .getArticleIndexItem(
              parent === 'news' ? 'about/news' : 'content/reactome-research-spotlight',
              slug
            )
            .subscribe({
              next: (article) =>
                this.replaceLeafBreadcrumb(
                  article?.title || this.formatSegmentLabel(slug),
                  fullPath
                ),
              error: (err: unknown) => {
                console.error('Error loading article for breadcrumb:', err);
                this.replaceLeafBreadcrumb(this.formatSegmentLabel(slug), fullPath);
              },
            });
        } else if (
          path_segments[0] === 'content' &&
          path_segments[1] === 'detail' &&
          path_segments[2] === 'person' &&
          path_segments.length >= 4
        ) {
          // Person profile page (/content/detail/person/:id where id is
          // ORCID or numeric dbId). Resolve to displayName via the
          // ContentService person endpoint which accepts both forms.
          this.breadcrumbs = [{ label: 'Search', link: '/content/query' }];
          const id = path_segments[3] ?? '';
          const fullPath = '/' + path_segments.join('/');
          this.appendLeafBreadcrumb(id, fullPath);
          this.http.get<Person>(`${CONTENT_SERVICE}/data/person/${id}`).subscribe({
            next: (p) => {
              if (p.displayName) this.replaceLeafBreadcrumb(p.displayName, fullPath);
            },
            // The leaf keeps the id; the page itself says what went wrong.
            error: () => undefined,
          });
        } else if (
          path_segments[0] === 'content' &&
          path_segments[1] === 'detail' &&
          path_segments.length >= 3
        ) {
          // Entity detail page (/content/detail/:id) -- /content and
          // /content/detail aren't landing pages, so we surface the search
          // page as the canonical parent: "Home > Search > <entity>". The
          // Search link round-trips to whatever search URL the user last
          // visited (preserving ?q= etc.), so they don't land on an empty
          // search form. The leaf starts as the raw stId and is replaced
          // with the entity displayName once /data/query/{id} responds.
          const { path: searchPath, ...search } = this.splitUrl(this.searchHistory.lastSearchUrl());
          this.breadcrumbs = [{ label: 'Search', link: searchPath, ...search }];
          const id = path_segments[2] ?? '';
          const fullPath = '/' + path_segments.join('/');
          this.appendLeafBreadcrumb(id, fullPath);
          this.http.get<PlainGraphObject>(`${CONTENT_SERVICE}/data/query/${id}`).subscribe({
            next: (entity) => {
              // Its names where its class has a list of them (a GO term's name is one text).
              const names = getProperty(entity, 'name');
              const label =
                entity.displayName || (Array.isArray(names) ? names[0] : undefined) || id;
              this.replaceLeafBreadcrumb(label, fullPath);
            },
            // The leaf keeps the id; the page itself says what went wrong.
            error: () => undefined,
          });
        } else if (path_segments.includes('faq') && path_segments.length > 2) {
          //In in an FAQ page, but not the main FAQ page
          //Remove all segements after 'faq' and before the last segment (which is the question)
          const faqIndex = path_segments.indexOf('faq');
          const modifiedSegments = [...path_segments];
          modifiedSegments.splice(faqIndex + 1, modifiedSegments.length - faqIndex - 2);
          this.updateBreadcrumbs(modifiedSegments);
        } else {
          this.updateBreadcrumbs(path_segments);
        }
      }
    });
  }

  updateBreadcrumbs(segments: string[]) {
    // navOptions arrives asynchronously; the effect in the constructor rebuilds
    // these once it does, so there is no need to poll for it here.
    this.lastSegments = segments;
    if (Object.keys(this.navOptions()).length === 0) return;

    this.breadcrumbs = [];
    let currentPath = '';
    let currentNavLevel: Record<string, NavLink> = this.navOptions();
    const schemaPath = this.isSchemaPath(segments);

    for (const segment of segments) {
      currentPath += '/' + segment;

      // Legacy schema instance URLs (/dataSchema/:className/instance/:dbId)
      // carry a literal "instance" segment that isn't routable on its own, so
      // it would render as a dead crumb. Skip it, but keep it in currentPath
      // so the dbId crumb still links to the URL the user is actually on.
      if (schemaPath && segment === 'instance') {
        continue;
      }

      // First, try to look up the nav link directly by segment key
      let matchedLink = currentNavLevel[segment];

      // If not found by key, search through all items at current level to find matching link
      if (!matchedLink) {
        for (const navLink of Object.values(currentNavLevel)) {
          if (navLink.link === currentPath) {
            matchedLink = navLink;
            break;
          }
        }
      }

      if (matchedLink) {
        // Use currentPath (always absolute, built from URL segments) rather
        // than matchedLink.link, which may be stored as a relative path in
        // nav-options.json. A relative routerLink resolves against the
        // current route and duplicates segments (e.g. /about/x/about/x).
        this.breadcrumbs.push({
          label: matchedLink.label,
          link: currentPath,
        });

        // Move to the next level of dropdown links if they exist
        currentNavLevel = matchedLink.dropdownLinks || {};
      } else {
        // If no match found, create a breadcrumb from the segment name
        this.breadcrumbs.push({
          label: this.formatSegmentLabel(segment),
          link: currentPath,
        });
        currentNavLevel = {};
      }
    }
    // The page's own leaf, named since (an article's title): a rebuild once
    // the site's navigation arrives would otherwise drop it.
    const leaf = this.leaf;
    if (leaf?.link === this.currentPath && this.breadcrumbs.at(-1)?.link !== leaf.link) {
      this.breadcrumbs.push(leaf);
    }
    this.cdr.markForCheck();
  }

  /** True for the schema browser routes, new (/dataSchema) and legacy. */
  private isSchemaPath(segments: string[]): boolean {
    return segments[0] === 'dataSchema' || (segments[0] === 'content' && segments[1] === 'schema');
  }

  /**
   * Append a leaf entry to breadcrumbs after updateBreadcrumbs() finishes
   * (it can be deferred while it polls for navOptions). Without this guard
   * an immediate push gets clobbered when the deferred update resolves.
   */
  private appendLeafBreadcrumb(label: string, link: string) {
    if (this.destroyed || link !== this.currentPath) return;
    if (Object.keys(this.navOptions()).length === 0) {
      setTimeout(() => this.appendLeafBreadcrumb(label, link), 50);
      return;
    }
    if (this.breadcrumbs[this.breadcrumbs.length - 1]?.link !== link) {
      this.breadcrumbs.push({ label, link });
      this.cdr.markForCheck();
    }
  }

  private replaceLeafBreadcrumb(label: string, link: string) {
    if (this.destroyed || link !== this.currentPath) return;
    if (Object.keys(this.navOptions()).length === 0) {
      setTimeout(() => this.replaceLeafBreadcrumb(label, link), 50);
      return;
    }
    this.leaf = { label, link };
    // The leaf may not be there yet: its append can still be waiting.
    const last = this.breadcrumbs[this.breadcrumbs.length - 1];
    if (last?.link === link) {
      this.breadcrumbs[this.breadcrumbs.length - 1] = { label, link };
    } else {
      this.breadcrumbs.push({ label, link });
    }
    this.cdr.markForCheck();
  }

  /**
   * Split a (possibly query-stringed) relative URL into a path + a params
   * record so it can be fed into Angular's [routerLink] + [queryParams].
   * RouterLink doesn't accept query strings embedded in the link string.
   */
  private splitUrl(url: string): { path: string; queryParams?: Record<string, string> } {
    const qIdx = url.indexOf('?');
    if (qIdx < 0) return { path: url };
    const path = url.substring(0, qIdx);
    const params = new URLSearchParams(url.substring(qIdx + 1));
    const queryParams: Record<string, string> = {};
    params.forEach((v, k) => {
      queryParams[k] = v;
    });
    return { path, queryParams };
  }

  /**
   * Segments that are acronyms rather than words. Title-casing turns "idg" into
   * "Idg", which reads as a typo -- and these are the only segments in the site
   * where capitalising the first letter is the wrong answer.
   */
  private static readonly ACRONYMS = new Set(['idg', 'api', 'doi', 'faq', 'orcid', 'toc']);

  /**
   * Format a URL segment into a readable label (e.g., "why-reactome" -> "Why Reactome")
   */
  private formatSegmentLabel(segment: string): string {
    // A content file's name starts with its number ("221-cypher-…"), which
    // means nothing to a reader (#1392); a bare number (a dbId) is kept.
    return segment
      .replace(/^\d+-(?=\D)/, '')
      .split('-')
      .map((word) =>
        BreadcrumbComponent.ACRONYMS.has(word.toLowerCase())
          ? word.toUpperCase()
          : word.charAt(0).toUpperCase() + word.slice(1)
      )
      .join(' ');
  }
}
