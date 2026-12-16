import { NgTemplateOutlet } from '@angular/common';
import { PageHeaderComponent } from '../../reactome-components/page-header/page-header.component';
import { ChangeDetectorRef, Component, OnInit, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { PageLayoutComponent } from '../../page-layout/page-layout.component';
import { forkJoin } from 'rxjs';
import { StateMessageComponent } from '../../shared/state-message/state-message.component';
import { classifyThirdPartyFailure, type FailureClass } from '../../../utils/failure';

import { CURRENT_CSV, PIPELINE_CSV, parseSheetCsv, type SheetTable } from './editorial-sheet';

@Component({
  selector: 'app-editorial-calendar',
  imports: [PageHeaderComponent, PageLayoutComponent, StateMessageComponent, NgTemplateOutlet],
  templateUrl: './editorial-calendar.component.html',
  styleUrl: './editorial-calendar.component.scss',
})
export class EditorialCalendarComponent implements OnInit {
  private http = inject(HttpClient);
  // Plain fields assigned from an async callback: the app is zoneless, so
  // nothing notices them changing without being told.
  private cdr = inject(ChangeDetectorRef);

  current: SheetTable = { headers: [], rows: [] };
  next: SheetTable = { headers: [], rows: [] };
  loading = true;
  /** Why the calendar could not be read; the sheets are a third party's. */
  failure: FailureClass | undefined;

  ngOnInit() {
    this.load();
  }

  /** Reads the calendar, again when the reader presses Try again. */
  load() {
    this.loading = true;
    this.failure = undefined;
    forkJoin({
      current: this.http.get(CURRENT_CSV, { responseType: 'text' }),
      pipeline: this.http.get(PIPELINE_CSV, { responseType: 'text' }),
    }).subscribe({
      next: ({ current, pipeline }) => {
        this.current = parseSheetCsv(current);
        this.next = parseSheetCsv(pipeline);
        this.loading = false;
        this.cdr.markForCheck();
      },
      error: (error: unknown) => {
        this.failure = classifyThirdPartyFailure(error);
        this.loading = false;
        this.cdr.markForCheck();
      },
    });
  }
}
