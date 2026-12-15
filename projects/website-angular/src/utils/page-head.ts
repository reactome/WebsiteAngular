import { DOCUMENT } from '@angular/common';
import { Injectable, Injector, effect, inject, signal, untracked } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { Router } from '@angular/router';

import { GeneralService } from '../../../pathway-browser/src/app/services/general.service';
import {
  STRUCTURED_DATA_ID,
  SITE_DESCRIPTION,
  defaultCard,
  headTags,
  objectCard,
  summaryOf,
  type HeadParts,
  type Pictured,
  type HeadTag,
} from './site-text';
import {
  citationsOf,
  dataCatalogLd,
  describesVersion,
  objectLd,
  type DescribedObject,
  type JsonLd,
} from './structured-data';

/** What a page's structured description is made with. */
export interface DescribeContext {
  origin: string;
  /** The page's canonical address. */
  canonical: string | undefined;
  /** The release's number, once the content service has said it. */
  version: string | undefined;
}

/** A page's structured description (T019), from where and what it is. */
export type Describe = (context: DescribeContext) => JsonLd | undefined;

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
  /** Its structured description, as the server writes it; none where not given. */
  describe?: Describe | undefined;
  /** Whether the description names the release (a pathway's): made again when it is known. */
  versioned?: boolean | undefined;
  /** The object whose card the page shows (T020): a pathway's picture; the default card where not given. */
  pictured?: Pictured | undefined;
}

/**
 * What the structured description reads of an object the page has from the
 * content service, as the server reads its answer (head.ts's objectRecord):
 * its ids, kind, species, summary and literature. Not its curators: the
 * decision of 14 Dec names them, but the server's answer does not carry them,
 * so both name Reactome alone for now (contracts/head.md).
 */
function describedObject(answer: unknown): DescribedObject | undefined {
  if (typeof answer !== 'object' || answer === null) return undefined;
  const fields: Record<string, unknown> = { ...answer };
  const { stId, displayName, schemaClass, speciesName } = fields;
  if (typeof displayName !== 'string' || typeof schemaClass !== 'string') return undefined;
  const object: DescribedObject = {
    displayName,
    schemaClass,
    citations: citationsOf(fields['literatureReference']),
  };
  if (typeof stId === 'string' && stId) object.stId = stId;
  if (typeof speciesName === 'string' && speciesName) object.speciesName = speciesName;
  const summary = summaryOf(fields['summation']);
  if (summary) object.summary = summary;
  return object;
}

/**
 * The head's description of an object's page, for `set`: a pathway's names
 * the release, made again once it is known.
 */
export function objectDescription(
  answer: unknown
): Pick<PageHeadFields, 'describe' | 'versioned' | 'pictured'> {
  const object = describedObject(answer);
  if (!object) return {};
  return {
    describe: ({ origin, version }) => objectLd(origin, object, version),
    versioned: describesVersion(object.schemaClass),
    pictured: picturedObject(answer, object),
  };
}

/** What the card is chosen by, as the server reads it (head.ts's objectRecord). */
function picturedObject(answer: unknown, object: DescribedObject): Pictured {
  const fields: Record<string, unknown> =
    typeof answer === 'object' && answer !== null ? { ...answer } : {};
  const { hasDiagram, hasEHLD } = fields;
  return {
    stId: object.stId,
    displayName: object.displayName,
    hasDiagram: hasDiagram === true,
    hasEHLD: hasEHLD === true,
  };
}

/** The home page's description: Reactome, as a catalogue. */
export const describeHome: Describe = ({ origin }) => dataCatalogLd(origin, SITE_DESCRIPTION);

/** The head's tags this service owns: those the server writes for each page. */
const OWNED =
  'meta[name="description"], meta[name="robots"], meta[name^="twitter:"], ' +
  `meta[property^="og:"], link[rel="canonical"], script#${STRUCTURED_DATA_ID}`;

/** A path as a canonical address names it: no query, fragment or trailing slash. */
export function canonicalPath(url: string): string {
  const path = url.split(/[?#]/)[0] ?? '';
  const trimmed = path.replace(/\/+$/, '');
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

/**
 * Keeps the page's head current as a reader moves around without a reload
 * (specs/038 T018): its title, description, canonical address, link-card tags
 * and structured description (T019), set wherever a page names itself (the
 * title strategy, an article, a content page, an object's page, a search, the
 * Pathway Browser's viewport).
 *
 * The server writes the first head before any script runs (T017); this
 * updates those same tags in place, by name (the structured description by its
 * id), and takes away the ones the new page has none of, so no tag is ever
 * there twice. The tags are site-text.ts's headTags, and the descriptions
 * structured-data.ts's, the server's own, so the two never disagree; the
 * canonical address names the page's own origin.
 */
@Injectable({ providedIn: 'root' })
export class PageHead {
  private readonly document = inject(DOCUMENT);
  private readonly title = inject(Title);
  // The router asks the title strategy for this service, so it is asked for
  // only when a page leaves its address to it; the release, only by a page
  // whose description names it.
  private readonly injector = inject(Injector);

  /** The description to make again once the release is known, for the page on show. */
  private readonly versioned = signal<{ describe: Describe; context: DescribeContext } | undefined>(
    undefined
  );

  constructor() {
    effect(() => {
      const pending = this.versioned();
      if (!pending) return;
      const version = this.release();
      if (version === pending.context.version) return;
      untracked(() => this.writeStructuredData(pending.describe({ ...pending.context, version })));
    });
  }

  /** The head of a page: its title, and its description or the site's. */
  set(fields: PageHeadFields): void {
    const origin = this.document.location.origin;
    const path =
      fields.path === undefined ? canonicalPath(this.injector.get(Router).url) : fields.path;
    const canonical = path === null ? undefined : origin + canonicalPath(path);
    const context: DescribeContext = {
      origin,
      canonical,
      version: fields.versioned ? untracked(() => this.release()) : undefined,
    };
    this.versioned.set(
      fields.describe && fields.versioned ? { describe: fields.describe, context } : undefined
    );
    this.apply({
      title: fields.title,
      description: fields.description || SITE_DESCRIPTION,
      canonical,
      image: fields.pictured ? objectCard(origin, fields.pictured) : defaultCard(origin),
      jsonLd: fields.describe?.(context),
      noindex: false,
      notFound: false,
    });
  }

  /** The head of a page that is not there: its title and noindex, as the server's 404 has. */
  notFound(title: string): void {
    this.versioned.set(undefined);
    this.apply({ title, noindex: true, notFound: true });
  }

  /** The release's number, or undefined until the content service says it (and on a curation graph). */
  private release(): string | undefined {
    return this.injector.get(GeneralService).current()?.toString();
  }

  private apply(parts: HeadParts): void {
    const head = this.document.head;
    const stale = new Set(head.querySelectorAll(OWNED));
    for (const tag of headTags(parts)) {
      if (tag.kind === 'title') {
        this.title.setTitle(tag.text);
        continue;
      }
      const existing = [...head.querySelectorAll(this.selector(tag))].find((element) =>
        stale.has(element)
      );
      const element = existing ?? head.appendChild(this.make(tag));
      stale.delete(element);
      this.fill(element, tag);
    }
    for (const element of stale) element.remove();
  }

  /** The structured description alone, made again: in place, or taken away. */
  private writeStructuredData(data: JsonLd | undefined): void {
    const head = this.document.head;
    const existing = head.querySelector(`script#${STRUCTURED_DATA_ID}`);
    if (!data) {
      existing?.remove();
      return;
    }
    const tag: HeadTag = { kind: 'json-ld', data };
    this.fill(existing ?? head.appendChild(this.make(tag)), tag);
  }

  private selector(tag: Exclude<HeadTag, { kind: 'title' }>): string {
    switch (tag.kind) {
      case 'meta':
        return `meta[${tag.attribute}="${tag.key}"]`;
      case 'canonical':
        return 'link[rel="canonical"]';
      case 'json-ld':
        return `script#${STRUCTURED_DATA_ID}`;
    }
  }

  private make(tag: Exclude<HeadTag, { kind: 'title' }>): Element {
    switch (tag.kind) {
      case 'meta': {
        const meta = this.document.createElement('meta');
        meta.setAttribute(tag.attribute, tag.key);
        return meta;
      }
      case 'canonical': {
        const link = this.document.createElement('link');
        link.setAttribute('rel', 'canonical');
        return link;
      }
      case 'json-ld': {
        // Data, never run: a script element of this type is not.
        const script = this.document.createElement('script');
        script.setAttribute('type', 'application/ld+json');
        script.id = STRUCTURED_DATA_ID;
        return script;
      }
    }
  }

  private fill(element: Element, tag: Exclude<HeadTag, { kind: 'title' }>): void {
    switch (tag.kind) {
      case 'meta':
        element.setAttribute('content', tag.content);
        return;
      case 'canonical':
        element.setAttribute('href', tag.href);
        return;
      case 'json-ld':
        element.textContent = JSON.stringify(tag.data);
        return;
    }
  }
}
