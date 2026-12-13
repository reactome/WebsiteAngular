import { PageHeaderComponent } from '../../reactome-components/page-header/page-header.component';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PageLayoutComponent } from '../../page-layout/page-layout.component';
import { StateMessageComponent } from '../../shared/state-message/state-message.component';
import { classifySiteFailure, type FailureClass } from '../../../utils/failure';
import { ContentService } from 'projects/website-angular/src/services/content.service';

import type {
  ArticleIndexItem,
  FaqGroup,
  FaqIndex,
} from 'projects/website-angular/src/types/article';

/** Folder names that sentence case alone gets wrong; any other is sentence-cased. */
const SECTION_NAMES: Readonly<Record<string, string>> = {
  'api-and-r': 'API and R',
  fiviz: 'ReactomeFIViz',
  'reactome-gsa': 'ReactomeGSA',
  'graph-database-and-cypher-query': 'Graph database and Cypher queries',
  'illustrations-figures': 'Illustrations and figures',
};

/**
 * The FAQ: categories, each either a list of questions or tabs of them.
 *
 * All state is signals, and rendering only reads it. The page used to choose a
 * category's default tab while rendering -- asking whether a tab was active
 * wrote the default into the state the question list had already read -- which
 * a development build reports as NG0100 and a production build renders from a
 * value that changed underneath it.
 */
@Component({
  selector: 'app-faq',
  imports: [PageHeaderComponent, PageLayoutComponent, RouterLink, StateMessageComponent],
  templateUrl: './faq.component.html',
  styleUrl: './faq.component.scss',
})
export class FaqComponent {
  private readonly content = inject(ContentService);

  /** Why the index could not be loaded: said, rather than shown as no questions. */
  readonly failure = signal<FailureClass | undefined>(undefined);

  private readonly faqIndex = signal<FaqIndex>({});

  constructor() {
    this.load();
  }

  /** Reads the index, again in place when the reader presses Try again. */
  load(): void {
    this.failure.set(undefined);
    // Without the index there is nothing to show: any failure is said.
    this.content.getFaqIndex().subscribe({
      next: (index) => this.faqIndex.set(index),
      error: (error: unknown) => this.failure.set(classifySiteFailure(error)),
    });
  }

  readonly categories = computed(() => Object.keys(this.faqIndex()));

  /** Categories the reader has closed; every category starts open. */
  private readonly collapsed = signal<ReadonlySet<string>>(new Set());

  /** Tabs the reader has chosen, by category; otherwise the first. */
  private readonly chosenTabs = signal<Readonly<Record<string, string>>>({});

  isCategoryExpanded(category: string): boolean {
    return !this.collapsed().has(category);
  }

  toggleCategory(category: string): void {
    const next = new Set(this.collapsed());
    if (next.has(category)) next.delete(category);
    else next.add(category);
    this.collapsed.set(next);
  }

  /** A category's tabs: every key but its own `articles`. Any tab at all shows the tab bar. */
  getSubcategories(category: string): string[] {
    return Object.keys(this.faqIndex()[category] ?? {}).filter((key) => key !== 'articles');
  }

  /** The tab showing for a category: the reader's choice, or the first. */
  activeTab(category: string): string | undefined {
    return this.chosenTabs()[category] ?? this.getSubcategories(category)[0];
  }

  setActiveTab(category: string, sub: string) {
    this.chosenTabs.update((tabs) => ({ ...tabs, [category]: sub }));
  }

  isActiveTab(category: string, sub: string): boolean {
    return this.activeTab(category) === sub;
  }

  getArticles(category: string, subcategory?: string): ArticleIndexItem[] {
    const entry = this.faqIndex()[category];
    const group: FaqGroup | ArticleIndexItem[] | undefined = subcategory
      ? entry?.[subcategory]
      : entry;
    return group && !Array.isArray(group) ? (group.articles ?? []) : [];
  }

  /**
   * A section's or tab's name, from its folder's. The questions are shown as
   * written: capitalising every word of them gave "Didn'T" and "Api And R".
   */
  sectionName(folder: string): string {
    const known = SECTION_NAMES[folder];
    if (known) return known;
    const words = folder.replace(/-/g, ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
  }
}
