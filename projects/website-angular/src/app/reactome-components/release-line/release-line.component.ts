import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { StatsService } from '../../../services/stats.service';

/**
 * "Release 98 · September 18, 2026": which release a listing of the database
 * is, under a page's header.
 *
 * The Table of Contents and the DOI listing are read off the database, and the
 * old site named the release and its date on both; a curator checked them
 * every release (spec 035, research R2), and the release checks now do
 * (`e2e/release/content-currency.spec.ts`). The number and the date come from
 * the database itself, as the homepage's do, so nothing is shown until it
 * answers; nor on the curation graph, which is not a release (the browser's
 * GeneralService never asks it for a version, so `versionNow` stays empty).
 */
@Component({
  selector: 'app-release-line',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (release()) {
      <p class="release-line">
        Release {{ release() }}
        @if (releaseDate(); as date) {
          <span>
            ·
            {{
              date.toLocaleDateString('en-us', { year: 'numeric', month: 'long', day: 'numeric' })
            }}
          </span>
        }
      </p>
    }
  `,
  styles: `
    .release-line {
      margin: 0;
      font-size: 15px;
      font-weight: 600;
      color: var(--on-surface-variant);
    }
  `,
})
export class ReleaseLineComponent {
  private readonly stats = inject(StatsService);
  /** '' until the database answers, and on the curation graph. */
  protected readonly release = this.stats.versionNow;
  protected readonly releaseDate = this.stats.releaseDate;
}
