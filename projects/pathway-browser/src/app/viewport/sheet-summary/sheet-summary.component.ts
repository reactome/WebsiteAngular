import { Component, computed, DestroyRef, inject, input, output, signal } from '@angular/core';
import { Clipboard } from '@angular/cdk/clipboard';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import type { SelectableObject } from '../../services/event.service';
import {
  compartmentNames,
  objectType,
} from '../../details/tabs/description-tab/first-screen/object-facts';
import { selectionAddress } from '../../shared/share-sheet/share-address';
import { CONTENT_DETAIL_PATH } from '../../../environments/environment';
import { UrlStateService } from '../../services/url-state.service';
import { isPathway } from '../../services/utils';

/** How long Share says "Link copied", in ms (as the share sheet's Copy link). */
const COPIED_FOR = 2000;

/**
 * What the phone's sheet says of a selection at half height, above the
 * panel's tabs (spec 034, T029, FR-024): its type, compartment and stable id
 * on one line, and its Details page and Share. Its name is the sheet's handle.
 *
 * And a finger's ways to what a mouse does with a right- or double-click
 * (T030, FR-026): Open diagram for a pathway other than the one open (a
 * double-click on a sub-pathway, an illustration's section or a pathway of
 * the overview), and Up a level in the overview (its right-click).
 */
@Component({
  selector: 'cr-sheet-summary',
  imports: [MatButtonModule, MatIconModule],
  templateUrl: './sheet-summary.component.html',
  styleUrl: './sheet-summary.component.scss',
  host: { '[class.many]': 'openable() || overview()' },
})
export class SheetSummaryComponent {
  readonly obj = input.required<SelectableObject>();
  /** The pathway open, which the shared address opens with the selection in it. */
  readonly pathway = input<string>();

  private readonly clipboard = inject(Clipboard);
  private readonly state = inject(UrlStateService);

  /** The overview, where no pathway is open. */
  readonly overview = computed(() => this.pathway() === undefined);

  /** Up a level, asked of the overview, which knows where the selection is. */
  readonly up = output<void>();

  /**
   * A pathway to open, not the one already open: in the overview any, as its
   * double-click opens any; in a diagram or an illustration one drawn on its
   * own, as the double-clicks there open only those. A sub-pathway drawn
   * inside the diagram open would open that same diagram again.
   */
  readonly openable = computed(() => {
    const obj = this.obj();
    if (!isPathway(obj) || obj.stId === this.pathway()) return false;
    return this.overview() || !!obj.hasDiagram || !!obj.hasEHLD;
  });

  /**
   * Protein, R-HSA-141409, cytosol: what is known of it, shown with dots
   * between. The compartment last, as the part a narrow phone cuts short.
   */
  readonly facts = computed(() => {
    const obj = this.obj();
    return [objectType(obj), obj.stId, compartmentNames(obj)[0]].filter(
      (fact): fact is string => !!fact
    );
  });

  readonly detailsPage = computed(() => `${CONTENT_DETAIL_PATH}/${this.obj().stId}`);

  /** The selection's address, by stable ids, which Share sends or copies. */
  readonly address = computed(() =>
    selectionAddress(document.baseURI, this.pathway(), this.obj().stId)
  );

  /** The browser's share sheet, where there is one; copying the address otherwise. */
  private readonly canShare = typeof navigator !== 'undefined' && 'share' in navigator;

  /** What the last copy came to, said on the button and read out. */
  readonly copy = signal<'copied' | 'failed' | undefined>(undefined);
  private copyTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.copyTimer));
  }

  share() {
    const url = this.address();
    if (!this.canShare) {
      this.copied(this.clipboard.copy(url));
      return;
    }
    navigator.share({ title: this.obj().displayName, url }).catch((error: unknown) => {
      // Closed by the reader, who has chosen not to share.
      if (error instanceof DOMException && error.name === 'AbortError') return;
      console.error('Could not share the selection', error);
      this.copied(this.clipboard.copy(url));
    });
  }

  /** The selected pathway's diagram, the selection kept, as a double-click opens it. */
  openDiagram() {
    void this.state.navigateTo(this.obj().stId, {
      queryParamsHandling: 'preserve',
      preserveFragment: true,
    });
  }

  private copied(done: boolean) {
    clearTimeout(this.copyTimer);
    this.copy.set(done ? 'copied' : 'failed');
    this.copyTimer = setTimeout(() => this.copy.set(undefined), COPIED_FOR);
  }
}
