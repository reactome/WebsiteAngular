import {
  AfterViewInit,
  ChangeDetectorRef,
  Component,
  computed,
  effect,
  signal,
  input,
  output,
  untracked,
  OnDestroy,
  viewChild,
  DestroyRef,
  inject,
} from '@angular/core';
import { MatStepper } from '@angular/material/stepper';
import { outputFromObservable, toSignal } from '@angular/core/rxjs-interop';
import { Store } from '@ngrx/store';
import { methodFeature } from './state/method/method.selector';
import { combineLatest, filter, firstValueFrom, map, Observable, take } from 'rxjs';
import { datasetFeature } from './state/dataset/dataset.selector';
import { datasetActions } from './state/dataset/dataset.actions';
import { analysisActions } from './state/analysis/analysis.actions';
import { Dataset } from './state/dataset/dataset.state';
import type { Method } from './state/method/method.state';
import type { Parameter } from './model/parameter.model';
import { CdkStep, StepperSelectionEvent } from '@angular/cdk/stepper';
import { analysisFeature } from './state/analysis/analysis.selector';
import { isDefined } from './utilities/utils';
import { MatDialog } from '@angular/material/dialog';
import { CancelDialogComponent } from './cancel-dialog/cancel-dialog.component';
import { TourUtilsService } from './services/tour-utils.service';
import { HeightService } from './services/height.service';
import { AnalysisResult } from './model/analysis-result.model';
import { MatIconRegistry } from '@angular/material/icon';
import { ActivatedRoute } from '@angular/router';
import { TourComponent } from './tour/tour.component';
import { OptionsComponent } from './options/options.component';

import { AnalysisMethodsComponent } from './analysis-methods/analysis-methods.component';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { MatListModule } from '@angular/material/list';
import { MatGridListModule } from '@angular/material/grid-list';
import { MatInputModule } from '@angular/material/input';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatStepperModule } from '@angular/material/stepper';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatMenuModule } from '@angular/material/menu';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatExpansionModule } from '@angular/material/expansion';
import { AnalysisComponent } from './analysis/analysis.component';
import { MatDialogModule } from '@angular/material/dialog';
import { ScrollableComponent } from './utilities/scrollable/scrollable.component';
import { LetDirective } from '@ngrx/component';
import { DatasetFormComponent } from './dataset-form/dataset-form.component';
import { CommonModule } from '@angular/common';
import { ReactomeTableModule } from 'reactome-table';
import { TourAnchorMatMenuDirective } from 'ngx-ui-tour-md-menu';

@Component({
  selector: 'gsa-form',
  templateUrl: './gsa-form.component.html',
  styleUrls: ['./gsa-form.component.scss'],
  host: { '[class.phone]': 'phone()' },
  imports: [
    CommonModule,
    MatProgressBarModule,
    MatCardModule,
    MatButtonModule,
    MatSlideToggleModule,
    MatFormFieldModule,
    MatSelectModule,
    FormsModule,
    MatListModule,
    MatGridListModule,
    MatInputModule,
    MatIconModule,
    MatTooltipModule,
    MatStepperModule,
    ReactiveFormsModule,
    MatProgressSpinnerModule,
    MatMenuModule,
    MatCheckboxModule,
    MatExpansionModule,
    MatDialogModule,
    ReactomeTableModule,
    LetDirective,
    TourAnchorMatMenuDirective,
    AnalysisMethodsComponent,
    DatasetFormComponent,
    OptionsComponent,
    AnalysisComponent,
    ScrollableComponent,
    TourComponent,
  ],
})
export class GsaFormComponent implements AfterViewInit, OnDestroy {
  private cdr = inject(ChangeDetectorRef);
  private store = inject(Store);
  tour = inject(TourUtilsService);
  height = inject(HeightService);
  private dialog = inject(MatDialog);
  private icons = inject(MatIconRegistry);
  private route = inject(ActivatedRoute);

  readonly stepper = viewChild.required<MatStepper>('stepper');
  // The stepper is moved on the next tick after a cancel or a restart. The
  // stepper is inside *ngrxLet and its queries are required, so a move that
  // lands after the form is destroyed would throw NG0951; each is cancelled
  // on destroy instead.
  private readonly destroyRef = inject(DestroyRef);
  private later(move: () => void) {
    // Also after destroy: onDestroy on a destroyed view throws (NG0911), and
    // there is no stepper left to move.
    if (this.destroyRef.destroyed) return;
    const timer = setTimeout(() => {
      unregister();
      move();
    });
    const unregister = this.destroyRef.onDestroy(() => clearTimeout(timer));
  }

  readonly setMethodStep = viewChild.required<CdkStep>('setMethodStep');
  readonly addDataStep = viewChild.required<CdkStep>('addDataStep');
  readonly optionStep = viewChild.required<CdkStep>('optionStep');
  readonly analysisStep = viewChild.required<CdkStep>('analysisStep');

  /**
   * Resolves only while the options step is the selected one, which is the
   * only time its validity gates anything.
   */
  readonly options = viewChild(OptionsComponent);

  selectedMethod$ = this.store.select(methodFeature.selectSelectedMethod);
  methodSelected$ = this.selectedMethod$.pipe(map((method) => method !== null));

  methodParameters$ = this.selectedMethod$.pipe(map((method) => method?.parameters));
  commonParameters$ = this.store.select(methodFeature.selectCommonParameters);
  parameters$ = combineLatest([this.methodParameters$, this.commonParameters$]).pipe(
    map(([method, common]) => [...(method || []), ...common])
  );

  datasetIds$ = this.store.select(datasetFeature.selectIds) as Observable<number[]>;
  datasets$ = this.store.select(datasetFeature.selectAll) as Observable<Dataset[]>;
  allSaved$: Observable<boolean> = this.store.select(datasetFeature.selectAllSaved);
  analysisId$: Observable<string> = this.store
    .select(analysisFeature.selectAnalysisId)
    .pipe(filter(isDefined));
  readonly analysisId = outputFromObservable(this.analysisId$);
  readonly analysisResult = outputFromObservable(
    this.store.select(analysisFeature.selectAnalysisResult)
  );
  reportRequired$ = this.commonParameters$.pipe(
    map(
      (parameters) =>
        (parameters.find((parameter) => parameter.name === 'create_reports')?.value ||
          false) as boolean
    )
  );
  readonly reportsRequired = outputFromObservable(this.reportRequired$);
  readonly analysisReports = outputFromObservable(this.store.select(analysisFeature.selectReports));

  readonly seeResultAction = input<'link' | ((result: AnalysisResult) => void)>('link');

  /**
   * Laid out for a phone: each step the width of the form, the steps' names
   * under their numbers, and Previous, Close and Next in a footer that sticks to
   * the bottom of whatever scrolls the form, in place of the round buttons
   * either side. The host says when, as it decides a phone for the rest of its
   * page (the library has no width of its own to go by); the host also scrolls
   * the form then, which no longer scrolls inside each step.
   */
  readonly phone = input(false);
  /** A phone's Close, tapped: the host closes the form. */
  readonly closeForm = output<void>();
  readonly tourComponent = viewChild.required(TourComponent);
  editable = true;

  constructor() {
    const icons = this.icons;

    effect(() => {
      // Read first so the tour starts once its component is in the view.
      const tour = this.tourComponent();
      if (this.route.snapshot.queryParams['gsa-tour']) untracked(() => this.beginTour(tour));
    });
    icons.registerFontClassAlias('gsa', 'reactome-icon');
  }

  ngAfterViewInit() {
    this.cdr.detectChanges();
  }

  ngOnDestroy(): void {
    this.analysisId$
      .pipe(take(1))
      .subscribe((analysisId) => this.store.dispatch(analysisActions.cancel({ analysisId })));
  }

  addDataset() {
    this.store.dispatch(datasetActions.add());
  }

  private readonly stepIndex = signal(0);
  private readonly tourState = toSignal(this.tour.state$, { initialValue: 'off' as const });

  /**
   * Whether the guided tour can start now: from the first step only, where it
   * begins -- later steps keep the first one's panels in the page, hidden, so
   * the tour would point at something the reader cannot see, and going back to
   * it resets their datasets -- and not while it is already running.
   */
  readonly canStartTour = computed(() => this.stepIndex() === 0 && this.tourState() === 'off');

  startTour() {
    if (this.canStartTour()) this.beginTour(this.tourComponent());
  }

  /** The tour, its steps readied for the layout it starts in. */
  private beginTour(tour: TourComponent) {
    tour.prepare(this.phone());
    this.tour.start();
  }

  async stepChange(
    $event: StepperSelectionEvent,
    vm: {
      method: Method | null;
      datasets: Dataset[];
      parameters: Parameter[];
      reportsRequired: boolean;
    }
  ) {
    this.stepIndex.set($event.selectedIndex);
    switch ($event.selectedStep) {
      case this.setMethodStep():
        this.store.dispatch(datasetActions.reset());
        break;
      case this.addDataStep():
        this.initDatasetFormIfNone();
        break;
      case this.optionStep():
        this.store.dispatch(datasetActions.initAnnotationColumns());
        break;
      case this.analysisStep():
        // The stepper is linear: the analysis step is reached with a method chosen.
        if (vm.method)
          this.store.dispatch(
            analysisActions.load({
              method: vm.method,
              datasets: vm.datasets,
              parameters: vm.parameters,
              reportsRequired: vm.reportsRequired,
            })
          );
        this.editable = false;
        break;
    }
  }

  private initDatasetFormIfNone() {
    this.datasets$
      .pipe(take(1))
      .subscribe((datasets) => (datasets.length === 0 ? this.addDataset() : null));
  }

  async cancel() {
    if (this.stepper().selected === this.analysisStep()) {
      const dialogRef = this.dialog.open<CancelDialogComponent, unknown, boolean>(
        CancelDialogComponent,
        {
          autoFocus: '#cancel',
          role: 'alertdialog',
        }
      );
      const cancel = await firstValueFrom(dialogRef.afterClosed());
      if (cancel) {
        // The analysis is cancelled first, so nothing about the form -- it may
        // have been closed while the dialog was open -- can stop it.
        this.analysisId$
          .pipe(take(1))
          .subscribe((analysisId) => this.store.dispatch(analysisActions.cancel({ analysisId })));
        this.editable = true;
        this.later(() => this.stepper().previous());
      }
    }
  }

  restartAnalysis() {
    this.analysisId$
      .pipe(take(1))
      .subscribe((analysisId) => this.store.dispatch(analysisActions.cancel({ analysisId })));
    this.editable = true;
    this.later(() => (this.stepper().selected = this.setMethodStep()));
  }
}
