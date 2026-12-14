import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { OrcidService } from './orcid.service';
import { type Outcome, outcomeOf } from './orcid';

/**
 * A sign-in's outcome, where the callback came back to (spec 031 FR-030):
 * the words for `?orcid=`, and the parameter, with its `reason`, then
 * removed from the address, so a reload or a shared link does not say it
 * again. On the Person page, and on the home page, where a sign-in whose
 * origin the service could not tell returns.
 */
@Component({
  selector: 'app-orcid-outcome',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (outcome(); as said) {
      <p
        class="orcid-outcome"
        [class.orcid-outcome-failed]="said.kind !== 'signed-in'"
        role="status"
      >
        {{ said.text }}
        <button
          type="button"
          class="orcid-outcome-close"
          aria-label="Dismiss"
          (click)="outcome.set(undefined)"
        >
          ×
        </button>
      </p>
    }
  `,
  styles: `
    .orcid-outcome {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      margin: 0 0 1rem;
      padding: 0.75rem 1rem;
      border-radius: 6px;
      border-left: 4px solid #a6ce39;
      background: color-mix(in srgb, #a6ce39 14%, transparent);
    }
    .orcid-outcome-failed {
      border-left-color: var(--error, #b3261e);
      background: color-mix(in srgb, var(--error, #b3261e) 10%, transparent);
    }
    .orcid-outcome-close {
      margin-left: auto;
      border: 0;
      background: none;
      font: inherit;
      font-size: 1.25rem;
      line-height: 1;
      cursor: pointer;
      color: inherit;
    }
  `,
})
export class OrcidOutcomeComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly orcid = inject(OrcidService);

  readonly outcome = signal<Outcome | undefined>(undefined);

  ngOnInit() {
    const params = this.route.snapshot.queryParamMap;
    const said = outcomeOf(params.get('orcid'), params.get('reason'));
    if (!said) return;
    this.outcome.set(said);
    // A sign-in that worked changed the status the page may already have read.
    if (said.kind === 'signed-in') void this.orcid.refresh();
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { orcid: null, reason: null },
      queryParamsHandling: 'merge',
      preserveFragment: true,
      replaceUrl: true,
    });
  }
}
