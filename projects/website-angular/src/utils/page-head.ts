import { DOCUMENT } from '@angular/common';
import { Injectable, Injector, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { Router } from '@angular/router';

import { SITE_DESCRIPTION, defaultCard, headTags, type HeadParts } from './site-text';

/** What a page says of itself in its head. */
export interface PageHeadFields {
  /** Its title, as pageTitle writes it. */
  title: string;
  /** Its description; the site's where it has none of its own. */
  description?: string | undefined;
  /**
   * Its canonical address's path ('/content/detail/R-HSA-109581'): the
   * address's own where not given (without its query or fragment), and no
   * canonical address at all where null.
   */
  path?: string | null | undefined;
}

/** The head's tags this service owns: those the server writes for each page. */
const OWNED =
  'meta[name="description"], meta[name="robots"], meta[name^="twitter:"], ' +
  'meta[property^="og:"], link[rel="canonical"]';

/** A path as a canonical address names it: no query, fragment or trailing slash. */
export function canonicalPath(url: string): string {
  const path = url.split(/[?#]/)[0] ?? '';
  const trimmed = path.replace(/\/+$/, '');
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

/**
 * Keeps the page's head current as a reader moves around without a reload
 * (specs/038 T018): its title, description, canonical address and link-card
 * tags, set wherever a page names itself (the title strategy, an article, a
 * content page, an object's page, a search, the Pathway Browser's viewport).
 *
 * The server writes the first head before any script runs (T017); this
 * updates those same tags in place, by name, and takes away the ones the new
 * page has none of, so no tag is ever there twice. The tags are site-text.ts's
 * headTags, the server's own, so the two never disagree; the canonical address
 * names the page's own origin.
 */
@Injectable({ providedIn: 'root' })
export class PageHead {
  private readonly document = inject(DOCUMENT);
  private readonly title = inject(Title);
  // The router asks the title strategy for this service, so it is asked for
  // only when a page leaves its address to it.
  private readonly injector = inject(Injector);

  /** The head of a page: its title, and its description or the site's. */
  set(fields: PageHeadFields): void {
    const origin = this.document.location.origin;
    const path =
      fields.path === undefined ? canonicalPath(this.injector.get(Router).url) : fields.path;
    this.apply({
      title: fields.title,
      description: fields.description || SITE_DESCRIPTION,
      canonical: path === null ? undefined : origin + canonicalPath(path),
      image: defaultCard(origin),
      noindex: false,
      notFound: false,
    });
  }

  /** The head of a page that is not there: its title and noindex, as the server's 404 has. */
  notFound(title: string): void {
    this.apply({ title, noindex: true, notFound: true });
  }

  private apply(parts: HeadParts): void {
    const head = this.document.head;
    const stale = new Set(head.querySelectorAll(OWNED));
    for (const tag of headTags(parts)) {
      if (tag.kind === 'title') {
        this.title.setTitle(tag.text);
        continue;
      }
      const [selector, make] =
        tag.kind === 'meta'
          ? ([
              `meta[${tag.attribute}="${tag.key}"]`,
              () => this.meta(tag.attribute, tag.key),
            ] as const)
          : (['link[rel="canonical"]', () => this.canonical()] as const);
      const existing = [...head.querySelectorAll(selector)].find((element) => stale.has(element));
      const element = existing ?? head.appendChild(make());
      stale.delete(element);
      if (tag.kind === 'meta') element.setAttribute('content', tag.content);
      else element.setAttribute('href', tag.href);
    }
    for (const element of stale) element.remove();
  }

  private meta(attribute: string, key: string): HTMLMetaElement {
    const meta = this.document.createElement('meta');
    meta.setAttribute(attribute, key);
    return meta;
  }

  private canonical(): HTMLLinkElement {
    const link = this.document.createElement('link');
    link.setAttribute('rel', 'canonical');
    return link;
  }
}
