import { PageHeaderComponent } from '../../reactome-components/page-header/page-header.component';
import { HttpClient } from '@angular/common/http';
import { ChangeDetectorRef, Component, OnInit, inject } from '@angular/core';
import { PageLayoutComponent } from '../../page-layout/page-layout.component';
import { StateMessageComponent } from '../../shared/state-message/state-message.component';
import { classifyThirdPartyFailure, type FailureClass } from '../../../utils/failure';

interface ResourceEntry {
  name: string;
  description: string;
  category: string;
}

const HTML_URL =
  'https://docs.google.com/spreadsheets/d/e/2PACX-1vRbRm3dc7Ms8AmDm4zR67jSWhFSb-Jgkf0vfyBdnMF-wfNC0aZJfK3ltVOe5lVwhHDgdtkYRHbtM4q9/pubhtml?gid=0&&fvid=FILTER_VIEW_ID&single=true&widget=false&headers=false&chrome=false';

@Component({
  selector: 'app-resources',
  imports: [PageHeaderComponent, PageLayoutComponent, StateMessageComponent],
  templateUrl: './resources.component.html',
  styleUrl: './resources.component.scss',
})
export class ResourcesComponent implements OnInit {
  private http = inject(HttpClient);
  // Plain fields assigned from an async callback: the app is zoneless, so
  // nothing notices them changing without being told.
  private cdr = inject(ChangeDetectorRef);

  entries: Record<string, ResourceEntry[]> = {};
  loading = true;
  /** Why the list could not be read; the sheet is a third party's. */
  failure: FailureClass | undefined;

  ngOnInit() {
    this.load();
  }

  /** Reads the list, again when the reader presses Try again. */
  load() {
    this.loading = true;
    this.failure = undefined;
    this.http.get(HTML_URL, { responseType: 'text' }).subscribe({
      next: (html) => {
        this.entries = this.parseHtml(html);
        this.loading = false;
        this.cdr.markForCheck();
      },
      error: (error: unknown) => {
        this.failure = classifyThirdPartyFailure(error);
        this.loading = false;
        this.cdr.markForCheck();
      },
    });
  }

  getKeys(obj: Record<string, unknown>): string[] {
    return Object.keys(obj);
  }

  getNumberOfEntries(category?: string): number {
    if (!category) {
      return Object.values(this.entries).reduce((sum, arr) => sum + arr.length, 0);
    }

    return this.entries[category]?.length || 0;
  }

  private parseHtml(html: string): Record<string, ResourceEntry[]> {
    const entries: Record<string, ResourceEntry[]> = {};
    const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/g;
    const cellRegex = /<td[^>]*>([\s\S]*?)<\/td>/g;
    const tagRegex = /<[^>]+>/g;

    let rowMatch;

    while ((rowMatch = rowRegex.exec(html)) !== null) {
      const rowHtml = rowMatch[1] ?? '';
      const cells: string[] = [];

      let cellMatch;
      const cellRe = new RegExp(cellRegex.source, 'g');
      while ((cellMatch = cellRe.exec(rowHtml)) !== null) {
        const cellHtml = cellMatch[1] ?? '';
        cells.push(cellHtml.replace(tagRegex, '').trim());
      }

      const [name, description, category] = cells;
      if (name === undefined || description === undefined || category === undefined) continue;

      (entries[category] ??= []).push({ name, description, category });
    }

    //Remove "category" entry if it exists (header row)
    delete entries['Category'];

    return entries;
  }
}
