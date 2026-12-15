import { Injectable, inject } from '@angular/core';
import { Route, RouterStateSnapshot, TitleStrategy } from '@angular/router';

import { PageHead, describeHome } from './page-head';
import { HOME_TITLE, pageTitle } from './site-text';

// The title's words live in site-text.ts, which the server shares to title the
// page it sends before any script runs (tools/site-head/head.ts).
export { HOME_TITLE, pageTitle };

/**
 * Sets a route's `title` as the page's on arriving at it; a route with none
 * gets the site's name until its page, once its data arrives, names itself
 * (an article, a pathway, a search). The rest of the head with it (T018): the
 * site's description and the address's canonical one, which a page that names
 * itself then replaces, so nothing of the page before is left behind.
 *
 * Only on arriving: a navigation the router answers with the same page (a new
 * query, a selection the Pathway Browser keeps in the address) leaves the
 * title alone. The page is the one that knows what it now shows, and the
 * route's generic title, set after it, overwrote the name it had given itself.
 */
@Injectable()
export class ReactomeTitleStrategy extends TitleStrategy {
  private readonly head = inject(PageHead);
  private shown?: Route | null;

  override updateTitle(snapshot: RouterStateSnapshot): void {
    let leaf = snapshot.root;
    while (leaf.firstChild) leaf = leaf.firstChild;
    const arrived = leaf.routeConfig !== this.shown;
    this.shown = leaf.routeConfig;
    if (!arrived) return;
    const own = this.buildTitle(snapshot);
    const home = own === HOME_TITLE;
    this.head.set({
      title: home ? HOME_TITLE : pageTitle(own),
      path: snapshot.url,
      describe: home ? describeHome : undefined,
    });
  }
}
