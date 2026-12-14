import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';
import { DatePipe } from '@angular/common';
import { UrlStateService } from '../../../services/url-state.service';
import { RecentAnalysesService, type RecentAnalysis } from '../recent-analyses';

/**
 * "Recent analyses on this phone" at the top of the analysis form (spec 034,
 * FR-032): each a button that opens its result, newest first, and Clear, which
 * forgets them all. Shown on a phone with at least one; the form says nothing
 * of it otherwise.
 */
@Component({
  selector: 'cr-recent-analyses',
  imports: [DatePipe],
  templateUrl: './recent-analyses.component.html',
  styleUrl: './recent-analyses.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecentAnalysesComponent {
  private readonly state = inject(UrlStateService);
  protected readonly recent = inject(RecentAnalysesService);

  /** A result was opened: the form has done its work. */
  readonly opened = output<void>();

  open(analysis: RecentAnalysis): void {
    this.state.analysis.set(analysis.token);
    this.opened.emit();
  }
}
