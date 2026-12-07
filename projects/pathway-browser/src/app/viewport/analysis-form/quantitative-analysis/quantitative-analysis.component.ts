import { Component, inject, input, output, signal, viewChild } from '@angular/core';
import { AnalysisResult } from 'reactome-gsa-form';
import { AnalysisService } from '../../../services/analysis.service';
import { UrlStateService } from '../../../services/url-state.service';
import { GsaFormComponent, GsaFormModule } from 'reactome-gsa-form';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { TypeDescriptionComponent } from '../type-description/type-description.component';
import { PhoneService } from '../../../shared/phone/phone';

@Component({
  selector: 'cr-quantitative-analysis',
  imports: [TypeDescriptionComponent, GsaFormModule, MatButton, MatIcon, MatTooltip],
  templateUrl: './quantitative-analysis.component.html',
  styleUrl: './quantitative-analysis.component.scss',
})
export class QuantitativeAnalysisComponent {
  private state: UrlStateService = inject(UrlStateService);
  public analysis: AnalysisService = inject(AnalysisService);
  /** A phone: the GSA form lays itself out for one (spec 034, T034). */
  readonly isPhone = inject(PhoneService).isPhone;

  readonly closed = output<{ status: 'finished' | 'premature' }>();
  readonly status = input.required<'open' | 'closed'>();

  readonly gsaId = signal<string>('');

  /** For its guided tour, which otherwise only a ?gsa-tour= parameter starts. */
  readonly form = viewChild(GsaFormComponent);

  gsaFinished(token: string | undefined) {
    if (!token) return;
    this.state.analysis.set(token);
    this.closed.emit({ status: 'finished' });
  }

  seeResultAction = (result: AnalysisResult) => {
    const link = result.reactome_links.find((link) => link.token);
    if (!link) return;
    this.state.analysis.set(link.token);
    this.closed.emit({ status: 'finished' });
  };
}
