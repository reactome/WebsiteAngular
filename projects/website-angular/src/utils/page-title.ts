import { Injectable, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { Route, RouterStateSnapshot, TitleStrategy } from '@angular/router';

import { HOME_TITLE, pageTitle } from './site-text';

// The title's words live in site-text.ts, which the server shares to title the
// page it sends before any script runs (tools/site-head/head.ts).
export { HOME_TITLE, pageTitle };

/**
 * Sets a route's `title` as the page's on arriving at it; a route with none
 * gets the site's name until its page, once its data arrives, names itself
 * (an article, a pathway, a search).
 *
 * Only on arriving: a navigation the router answers with the same page (a new
 * query, a selection the Pathway Browser keeps in the address) leaves the
 * title alone. The page is the one that knows what it now shows, and the
 * route's generic title, set after it, overwrote the name it had given itself.
 */
@Injectable()
export class ReactomeTitleStrategy extends TitleStrategy {
  private readonly title = inject(Title);
  private shown?: Route | null;

  override updateTitle(snapshot: RouterStateSnapshot): void {
    let leaf = snapshot.root;
    while (leaf.firstChild) leaf = leaf.firstChild;
    const arrived = leaf.routeConfig !== this.shown;
    this.shown = leaf.routeConfig;
    if (!arrived) return;
    const own = this.buildTitle(snapshot);
    this.title.setTitle(own === HOME_TITLE ? HOME_TITLE : pageTitle(own));
  }
}
