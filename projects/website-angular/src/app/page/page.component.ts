import { PageHeaderComponent } from '../reactome-components/page-header/page-header.component';
import {
  ApplicationRef,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  ElementRef,
  EnvironmentInjector,
  inject,
  OnInit,
  type ComponentRef,
} from '@angular/core';
import { PageLayoutComponent } from '../page-layout/page-layout.component';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type { Subscription } from 'rxjs';
import { HttpErrorResponse } from '@angular/common/http';
import { ContentService, type PageContent } from '../../services/content.service';
import { marked } from 'marked';
import addImageSizes from '../../utils/addImageSizes';
import renderContentBody from '../../utils/renderContentBody';
import sanitize from '../../utils/sanitize';
import { StatsService } from '../../services/stats.service';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { pageDescription } from '../../utils/page-description';
import { PageHead } from '../../utils/page-head';
import { pageTitle } from '../../utils/page-title';
import { ViewportScroller } from '@angular/common';
import loadHubspotMeetingsIfPresent from '../../utils/loadHubspotMeetingsIfPresent';
import { applyRelease, needsRelease, releaseWithin } from './release-placeholder';
import rewriteContentUrls from '../../utils/rewriteContentUrls';
import { IS_CURATOR } from '../../../../pathway-browser/src/environments/environment';
import { PageNotFoundComponent } from '../page-not-found/page-not-found.component';
import { hasContentComponents, mountContentComponents } from './content-components';

@Component({
  selector: 'app-page',
  imports: [PageHeaderComponent, PageLayoutComponent, PageNotFoundComponent, RouterLink],
  templateUrl: './page.component.html',
  styleUrl: './page.component.scss',
})
export class PageComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private contentService = inject(ContentService);
  private sanitizer = inject(DomSanitizer);
  private stats = inject(StatsService);
  private elementRef = inject<ElementRef<HTMLElement>>(ElementRef);
  private viewportScroller = inject(ViewportScroller);
  // Async callbacks assign to plain fields, so Angular has to be told
  // explicitly that the view needs re-rendering.
  private cdr = inject(ChangeDetectorRef);
  private application = inject(ApplicationRef);
  private environmentInjector = inject(EnvironmentInjector);
  /** Site components the body includes (content-components.ts), destroyed with it. */
  private included: ComponentRef<unknown>[] = [];
  private destroyed = false;
  /**
   * The page being fetched, and how many have been asked for, so a late answer
   * is dropped: going from one page to another before the first had come, its
   * answer would otherwise set its head and body over the second's (as the
   * article page does).
   */
  private request: Subscription | undefined;
  private asked = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.request?.unsubscribe();
      this.removeIncluded();
    });
  }

  private removeIncluded(): void {
    for (const ref of this.included) ref.destroy();
    this.included = [];
  }

  page: PageContent | null = null;
  renderedContent: SafeHtml = '';
  loading = false;
  error: string | null = null;
  // A page that was never migrated is not the same as a page that failed to
  // load, and saying "Error loading page" for both reads as a server fault for
  // what is simply a URL we do not have.
  notFound = false;
  requestedPath = '';

  // Landing directly on e.g. /documentation/userguide/reactome-fiviz#Overview
  // can't be left to the router: the body arrives from an HTTP request well
  // after navigation completes, so at the moment the router would scroll there
  // is no element with that id yet. Re-try the scroll once the content has
  // actually been rendered.
  private scrollToRequestedAnchor(): void {
    const fragment = this.route.snapshot.fragment;
    if (fragment) this.viewportScroller.scrollToAnchor(fragment);
  }

  ngOnInit() {
    // The `/404` route: the same page, with no address to name.
    if (this.route.snapshot.data['notFound'] === true) {
      this.markNotFound();
      return;
    }
    this.route.url.subscribe((segments) => {
      const [section] = segments;
      if (!section) {
        this.markNotFound();
        this.cdr.markForCheck();
        return;
      }

      // Build the path from URL segments (e.g., about/userguide/pathway-browser)
      let path = segments.map((s) => s.path).join('/');
      this.requestedPath = path;
      // Strip the '{pageType}/' prefix since content is in content/{pageType}/
      if (path.startsWith(section.path + '/')) {
        path = path.substring(section.path.length + 1);
      } else if (path === section.path) {
        path = 'index';
      }
      if (path) {
        // loadPage reports its own failures through the subscribe error handler.
        void this.loadPage(section.path, path);
      }
    });
  }

  private head = inject(PageHead);

  /** A page we do not have: said in the tab too, which kept the site's name alone. */
  private markNotFound(): void {
    this.notFound = true;
    this.head.notFound(pageTitle('Page not found'));
  }

  private async loadPage(pageType: string, slug: string) {
    this.request?.unsubscribe();
    const asked = ++this.asked;
    /** Another page has been asked for since this one. */
    const superseded = () => asked !== this.asked;
    this.loading = true;
    this.error = null;

    this.request = this.contentService.getPage(pageType, slug).subscribe({
      next: (page) => {
        // Callback kept synchronous: an async one hands a promise to code
        // that ignores it, so any rejection in here would vanish.
        void (async () => {
          if (superseded()) return;
          if (page) {
            this.page = page;
            this.head.set({
              title: pageTitle(page.title),
              description: pageDescription({ description: page.description }, page.body),
            });
            let html = await marked(page.body);
            if (needsRelease(html)) {
              const release = await releaseWithin(this.stats.getVersion(), { skip: IS_CURATOR });
              if (release) html = applyRelease(html, release);
            }
            // Another page was chosen while this one was drawn.
            if (superseded()) return;
            html = rewriteContentUrls(html);
            // renderContentBody holds the chain every content body needs, and
            // why each step is there. `addImageSizes` last of the html steps, so it sees every `<img>`
            // the others produced. Without it a content image reserves no space
            // until it loads, and a reader who clicks a heading in the table of
            // contents is carried away from it as the images above arrive --
            // measured at 2,793px off on the FIViz page, which has 116.
            this.renderedContent = sanitize(
              addImageSizes(renderContentBody(html), page.imageSizes),
              this.sanitizer
            );
            this.loading = false;
            // `await marked(...)` resumes in a microtask, so this assignment is
            // detached from the subscribe callback as far as Angular is
            // concerned -- without this the rendered body never appears.
            this.cdr.markForCheck();
            // Let Angular flush the bound innerHTML before we look for
            // third-party embed placeholders inside it, or for the anchor a
            // deep link asked for.
            this.removeIncluded();
            setTimeout(() => {
              loadHubspotMeetingsIfPresent(this.elementRef.nativeElement);
              if (hasContentComponents(html)) {
                mountContentComponents(
                  this.elementRef.nativeElement,
                  this.application,
                  this.environmentInjector
                )
                  .then((refs) => {
                    // Made after the page had gone: nothing would destroy them.
                    if (this.destroyed) refs.forEach((ref) => ref.destroy());
                    else this.included.push(...refs);
                  })
                  .catch((error) => console.error('Could not include a site component', error));
              }
              this.scrollToRequestedAnchor();
            }, 0);
          } else {
            this.markNotFound();
            this.loading = false;
            this.cdr.markForCheck();
          }
        })().catch((error) => console.error('Could not render page content', error));
      },
      error: (err: unknown) => {
        // Content is compiled to one JSON file per page, so "this page does not
        // exist" arrives as a 404 on that file rather than as a null body --
        // which is why the null branch above never fires for a missing page.
        if (err instanceof HttpErrorResponse && err.status === 404) {
          this.markNotFound();
        } else {
          this.error = 'Error loading page.';
          console.error('Issue Loading Page: ', err);
        }
        this.loading = false;
        this.cdr.markForCheck();
      },
    });
  }
}
