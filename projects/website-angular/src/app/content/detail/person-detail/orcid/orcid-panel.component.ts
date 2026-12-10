import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { MatButton } from '@angular/material/button';
import { OrcidService } from './orcid.service';
import { orcidMode, signInUrl } from './orcid';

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
  imports: [MatButton, RouterLink],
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
  readonly mode = computed(() =>
    orcidMode(this.status(), { dbId: this.dbId(), orcidId: this.orcidId() })
  );
  readonly busy = signal(false);
  /** A claim or removal runs: disconnecting waits (FR-034). */
  readonly running = this.orcid.running;
  readonly failed = signal(false);
  protected readonly CLAIM_GUIDE = CLAIM_GUIDE;

  private readonly confirm = viewChild<ElementRef<HTMLDialogElement>>('confirm');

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

  async disconnect() {
    this.confirm()?.nativeElement.close();
    this.busy.set(true);
    this.failed.set(!(await this.orcid.disconnect()));
    this.busy.set(false);
  }
}
