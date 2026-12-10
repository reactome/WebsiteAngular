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
import { Router } from '@angular/router';
import { MatButton } from '@angular/material/button';
import { MatProgressBar } from '@angular/material/progress-bar';
import type { OrcidJob, OrcidList } from '../../../../../../../contract/orcid.ts';
import { OrcidService } from './orcid.service';
import { confirmation, LISTS, type Lists, summaryLines } from './claim';
import { signInUrl } from './orcid';

/** Every list: "Claim all your works". */
export const ALL_LISTS: readonly OrcidList[] = LISTS.map((one) => one.list);

/**
 * A claim from the Person page (spec 031 T023): the confirmation first
 * (FR-033), the progress view while the job runs (FR-034), the summary when
 * it ends (FR-035), and an error's words (FR-031). The buttons that start a
 * claim are the page's; they call `ask`.
 */
@Component({
  selector: 'app-orcid-job',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButton, MatProgressBar],
  templateUrl: './orcid-job.component.html',
  styleUrl: './orcid-job.component.scss',
})
export class OrcidJobComponent {
  protected readonly orcid = inject(OrcidService);
  private readonly router = inject(Router);

  /** The Person whose page this is, and its four lists. */
  readonly dbId = input.required<number>();
  readonly lists = input.required<Lists>();

  /** The lists the open confirmation is for. */
  readonly asking = signal<readonly OrcidList[]>([]);
  readonly sentence = computed(() => confirmation(this.lists(), this.asking()));
  readonly askingAll = computed(() => this.asking().length === ALL_LISTS.length);

  /** The job that ended, for the summary; kept while the dialog shows. */
  readonly ended = signal<OrcidJob | undefined>(undefined);
  readonly lines = computed(() => {
    const job = this.ended();
    return job ? summaryLines(job) : [];
  });
  /** The signed-in iD's record, not the Person's (C32). */
  readonly record = computed(() => `https://orcid.org/${this.orcid.status()?.orcid ?? ''}`);

  private readonly confirm = viewChild.required<ElementRef<HTMLDialogElement>>('confirm');
  private readonly summary = viewChild.required<ElementRef<HTMLDialogElement>>('summary');
  private readonly failure = viewChild.required<ElementRef<HTMLDialogElement>>('failure');

  constructor() {
    effect(() => {
      const job = this.orcid.job();
      if (!job || job.state === 'running') return;
      untracked(() => {
        this.ended.set(job);
        const dialog = this.summary().nativeElement;
        if (!dialog.open) dialog.showModal();
      });
    });
    effect(() => {
      if (!this.orcid.error()) return;
      untracked(() => {
        const dialog = this.failure().nativeElement;
        if (!dialog.open) dialog.showModal();
      });
    });
  }

  /** Opens the confirmation for these lists; nothing is sent until Claim (C30). */
  ask(lists: readonly OrcidList[]) {
    this.asking.set(lists);
    this.confirm().nativeElement.showModal();
  }

  cancel() {
    this.confirm().nativeElement.close();
  }

  async claim() {
    this.confirm().nativeElement.close();
    await this.orcid.claim(this.dbId(), this.asking());
  }

  percent(job: OrcidJob): number {
    return job.total > 0 ? (100 * job.done) / job.total : 0;
  }

  closeSummary() {
    this.summary().nativeElement.close();
  }

  /** The summary closed, however: the page is as it was (FR-035). */
  summaryClosed() {
    this.ended.set(undefined);
    this.orcid.dismissJob();
  }

  closeFailure() {
    this.failure().nativeElement.close();
  }

  signIn(): string {
    return signInUrl(this.router.url);
  }
}
