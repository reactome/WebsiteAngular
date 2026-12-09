import { Component, computed, DestroyRef, inject, input, signal } from '@angular/core';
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

/** How long Share says "Link copied", in ms (as the share sheet's Copy link). */
const COPIED_FOR = 2000;

/**
 * What the phone's sheet says of a selection at half height, above the
 * panel's tabs (spec 034, T029, FR-024): its type, compartment and stable id
 * on one line, and its Details page and Share. Its name is the sheet's handle.
 */
@Component({
  selector: 'cr-sheet-summary',
  imports: [MatButtonModule, MatIconModule],
  templateUrl: './sheet-summary.component.html',
  styleUrl: './sheet-summary.component.scss',
})
export class SheetSummaryComponent {
  readonly obj = input.required<SelectableObject>();
  /** The pathway open, which the shared address opens with the selection in it. */
  readonly pathway = input<string>();

  private readonly clipboard = inject(Clipboard);

  /**
   * "Protein · R-HSA-141409 · cytosol", what is known of it: the compartment
   * last, as the part a narrow phone cuts short.
   */
  readonly facts = computed(() => {
    const obj = this.obj();
    return [objectType(obj), obj.stId, compartmentNames(obj)[0]]
      .filter((fact): fact is string => !!fact)
      .join(' · ');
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

  private copied(done: boolean) {
    clearTimeout(this.copyTimer);
    this.copy.set(done ? 'copied' : 'failed');
    this.copyTimer = setTimeout(() => this.copy.set(undefined), COPIED_FOR);
  }
}
