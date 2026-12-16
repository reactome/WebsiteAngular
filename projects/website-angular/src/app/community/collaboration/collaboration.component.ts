import { PageHeaderComponent } from '../../reactome-components/page-header/page-header.component';
import { ChangeDetectorRef, Component, OnInit, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { PageLayoutComponent } from '../../page-layout/page-layout.component';
import { StateMessageComponent } from '../../shared/state-message/state-message.component';
import { classifyThirdPartyFailure, type FailureClass } from '../../../utils/failure';
import { parseReviewSheet, type ReviewPathway } from './collaboration-sheet';

//TODO: should go in a config file
const HTML_URL =
  'https://docs.google.com/spreadsheets/d/e/2PACX-1vRorn50RGvdhBflvIAMwr7zgsj3GQrsgBBOuzM6MaKN5ntPcTYRQiCNk5OcYt0aumeLjcUTbhDb_omc/pubhtml/sheet?headers=false&gid=1133159892';

@Component({
  selector: 'app-collaboration',
  imports: [PageHeaderComponent, PageLayoutComponent, RouterLink, StateMessageComponent],
  templateUrl: './collaboration.component.html',
  styleUrl: './collaboration.component.scss',
})
export class CollaborationComponent implements OnInit {
  private http = inject(HttpClient);
  // Plain fields assigned from an async callback: the app is zoneless, so
  // nothing notices them changing without being told.
  private cdr = inject(ChangeDetectorRef);

  entries: ReviewPathway[] = [];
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
        try {
          this.entries = parseReviewSheet(html);
        } catch (error: unknown) {
          // The sheet answered, but not as a list of pathways: its layout
          // changed in a way the columns cannot be found in.
          console.error('The list of pathways seeking reviewers could not be read', error);
          this.failure = 'failed';
        }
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

  /** For a row with no contact of its own; the subject encoded, so an & or # in a name survives. */
  fallbackContact(entry: ReviewPathway): string {
    return `mailto:help@reactome.org?subject=${encodeURIComponent(`Reviewing: ${entry.pathway}`)}`;
  }

  /** The topics, as the sheet writes them. */
  get topicCount(): number {
    return new Set(this.entries.map((e) => e.topic.trim().toLowerCase())).size;
  }
}
