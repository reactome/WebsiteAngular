import {
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { Clipboard, CdkCopyToClipboard } from '@angular/cdk/clipboard';
import { MAT_BOTTOM_SHEET_DATA, MatBottomSheetRef } from '@angular/material/bottom-sheet';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { RESULT_KEPT } from './share-address';

/** What the sheet shares: the result's address, and its pathways as CSV where there is such a file. */
export interface ShareSheetData {
  /** The result's address (`resultAddress`). */
  address: string;
  /** The Download tab's pathway CSV; none for a ReactomeGSA result, which has no such file. */
  csv?: string | undefined;
  /** The title the phone's share sheet gives the link. */
  title: string;
}

/** How long Copy link says "Copied", in ms (as the details panel's copy buttons). */
const COPIED_FOR = 2000;

/**
 * The share sheet of an analysis result (spec 034, User Story 8, FR-031): the
 * result's address, to copy or to send with the phone's own share sheet and
 * open later on a computer; its pathways as CSV; and how long Reactome keeps
 * the result. Opened from the phone's results list.
 */
@Component({
  selector: 'cr-share-sheet',
  imports: [CdkCopyToClipboard, MatButtonModule, MatIconModule],
  templateUrl: './share-sheet.component.html',
  styleUrl: './share-sheet.component.scss',
})
export class ShareSheetComponent {
  readonly data = inject<ShareSheetData>(MAT_BOTTOM_SHEET_DATA);
  private readonly sheet = inject<MatBottomSheetRef<ShareSheetComponent>>(MatBottomSheetRef);
  private readonly clipboard = inject(Clipboard);

  readonly kept = RESULT_KEPT;

  /** The browser's share sheet, where there is one; copying the address otherwise. */
  readonly canShare = typeof navigator !== 'undefined' && 'share' in navigator;

  /** What became of the last copy: said on Copy link and read out. */
  private readonly copy = signal<'copied' | 'failed' | undefined>(undefined);
  private copyTimer?: ReturnType<typeof setTimeout>;
  readonly copied = computed(() => this.copy() === 'copied');
  readonly status = computed(() => {
    const copy = this.copy();
    if (copy === 'copied') return 'Link copied';
    if (copy === 'failed') return 'Could not copy the link';
    return '';
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.copyTimer));
  }

  private readonly address = viewChild.required<ElementRef<HTMLInputElement>>('address');

  /**
   * Copy link's, and Share…'s where it copies. A refused copy leaves the
   * address selected, for the reader to copy (spec 034, edge cases).
   */
  onCopied(done: boolean) {
    clearTimeout(this.copyTimer);
    this.copy.set(done ? 'copied' : 'failed');
    if (!done) {
      const address = this.address().nativeElement;
      address.focus();
      address.select();
    }
    this.copyTimer = setTimeout(() => this.copy.set(undefined), COPIED_FOR);
  }

  /**
   * The phone's share sheet. A reader who closes it has chosen not to share;
   * a sheet that refuses (a web view's, one not allowed here) leaves copying,
   * as where there is no sheet.
   */
  share() {
    const url = this.data.address;
    if (!this.canShare) {
      this.onCopied(this.clipboard.copy(url));
      return;
    }
    navigator.share({ title: this.data.title, url }).catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      console.error('Could not share the result', error);
      this.onCopied(this.clipboard.copy(url));
    });
  }

  close() {
    this.sheet.dismiss();
  }
}
