import { DOCUMENT } from '@angular/common';
import { Component, DestroyRef, inject, input } from '@angular/core';
import { SidebarComponent } from '../sidebar/sidebar.component';
import { BreadcrumbComponent } from '../breadcrumb/breadcrumb.component';

@Component({
  selector: 'app-page-layout',
  imports: [SidebarComponent, BreadcrumbComponent],
  templateUrl: './page-layout.component.html',
  styleUrl: './page-layout.component.scss',
})
export class PageLayoutComponent {
  readonly showSidebar = input(true);
  readonly showBreadcrumb = input(true);
  /**
   * The breadcrumb's one entry after Home, in place of the one made from the
   * address: the not-found page's "Page not found", which would otherwise
   * make a page name out of the missing address ("No Such Page").
   */
  readonly crumb = input<string>();
  // When true, the page projects its own sidebar content via the
  // `[pageSidebar]` ng-content slot instead of the default nav sidebar.
  readonly customSidebar = input(false);

  /**
   * The homepage's faint Voronoi outlines behind every page laid out here,
   * footer included, on the homepage footer's light colour (styles.scss,
   * `page-voronoi`): one surface for the site's own pages, the homepage's
   * texture without its teal. The body draws it while such a page is open.
   */
  constructor() {
    const body = inject(DOCUMENT).body;
    body.classList.add('page-voronoi');
    inject(DestroyRef).onDestroy(() => body.classList.remove('page-voronoi'));
  }
}
