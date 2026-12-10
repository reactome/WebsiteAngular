import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { NgOptimizedImage } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { MatButton } from '@angular/material/button';
import { OrcidService } from './orcid.service';
import { LetUsKnowComponent } from './let-us-know.component';
import { orcidMode, recordOf, signInUrl } from './orcid';

/** The user guide's page on claiming (FR-029). */
const CLAIM_GUIDE = '/documentation/userguide/claim-your-work';

/**
 * The Person page's ORCID controls (spec 031 FR-029): sign-in for a visitor
 * not signed in, on every Person page; once signed in, the signed-in iD and
 * "Disconnect Reactome from my ORCID", behind FR-041's confirmation, and on
 * a Person with another iD the notice that it is not theirs. Nothing while
 * the feature is off, or its status unread.
 */
@Component({
  selector: 'app-orcid-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButton, NgOptimizedImage, RouterLink, LetUsKnowComponent],
  templateUrl: './orcid-panel.component.html',
  styleUrl: './orcid-panel.component.scss',
})
export class OrcidPanelComponent {
  private readonly orcid = inject(OrcidService);
  private readonly router = inject(Router);

  /** The Person whose page this is. */
  readonly dbId = input.required<number>();
  readonly orcidId = input<string | undefined>(undefined);
  readonly name = input.required<string>();

  readonly status = this.orcid.status;
  /** The signed-in iD's record, shown and linked as ORCID's guidelines ask (T032). */
  readonly record = computed(() => recordOf(this.status()));
  readonly mode = computed(() =>
    orcidMode(this.status(), { dbId: this.dbId(), orcidId: this.orcidId() })
  );
  readonly busy = signal(false);
  /** A claim or removal runs: disconnecting waits (FR-034). */
  readonly running = this.orcid.running;
  readonly failed = signal(false);
  protected readonly CLAIM_GUIDE = CLAIM_GUIDE;

  /** "Remove Reactome works from my ORCID record (N)": on the person's own page, once the record holds any (FR-029). */
  readonly removable = computed(() =>
    this.mode() === 'own' ? (this.orcid.works()?.length ?? 0) : 0
  );

  private readonly confirm = viewChild<ElementRef<HTMLDialogElement>>('confirm');
  private readonly confirmRemove = viewChild<ElementRef<HTMLDialogElement>>('confirmRemove');

  constructor() {
    // The record's works, read when the page turns out to be the signed-in person's own.
    effect(() => {
      if (this.mode() === 'own') untracked(() => void this.orcid.loadWorks());
    });
  }

  /** The sign-in, coming back to this page. */
  signIn(): string {
    return signInUrl(this.router.url);
  }

  askDisconnect() {
    this.failed.set(false);
    this.confirm()?.nativeElement.showModal();
  }

  cancel() {
    this.confirm()?.nativeElement.close();
  }

  askRemove() {
    this.confirmRemove()?.nativeElement.showModal();
  }

  cancelRemove() {
    this.confirmRemove()?.nativeElement.close();
  }

  async remove() {
    this.confirmRemove()?.nativeElement.close();
    await this.orcid.remove();
  }

  async disconnect() {
    this.confirm()?.nativeElement.close();
    this.busy.set(true);
    this.failed.set(!(await this.orcid.disconnect()));
    this.busy.set(false);
  }
}
