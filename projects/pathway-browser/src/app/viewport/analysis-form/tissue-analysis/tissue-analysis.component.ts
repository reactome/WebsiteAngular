import {
  Component,
  computed,
  effect,
  ElementRef,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
  inject,
} from '@angular/core';
import { MatFormField, MatLabel, MatOption, MatSelect } from '@angular/material/select';
import { TissueExperimentService } from './tissue-experiment/tissue-experiment.service';
import { MatProgressSpinner } from '@angular/material/progress-spinner';
import { MatTooltip } from '@angular/material/tooltip';
import type * as TissueExperiment from './tissue-experiment/tissue-experiment.model';
import { AnalysisService } from '../../../services/analysis.service';
import type { DotLottie } from '@lottiefiles/dotlottie-web';
import { LottieService } from '../../../services/lottie.service';
import {
  CdkDrag,
  CdkDragDrop,
  CdkDropList,
  moveItemInArray,
  transferArrayItem,
} from '@angular/cdk/drag-drop';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
type Summary = TissueExperiment.Summary;
import { MatStep, MatStepper, MatStepperNext, MatStepperPrevious } from '@angular/material/stepper';
import { AbstractControl, FormBuilder, FormControl } from '@angular/forms';
import { UrlStateService } from '../../../services/url-state.service';
import { DarkService } from '../../../services/dark.service';
import { analysisFailure, type AnalysisFailure } from '../analysis-failure';
import { StateMessageComponent } from '../../../../../../website-angular/src/app/shared/state-message/state-message.component';
import { TypeDescriptionComponent } from '../type-description/type-description.component';
import { PhoneService } from '../../../shared/phone/phone';
import { firstRows, moreRowsLabel, PREVIEW_ROWS } from '../../../shared/phone/more-rows';

@Component({
  selector: 'cr-tissue-analysis',
  imports: [
    StateMessageComponent,
    TypeDescriptionComponent,
    MatSelect,
    MatProgressSpinner,
    MatOption,
    MatTooltip,
    MatLabel,
    MatFormField,
    CdkDropList,
    CdkDrag,
    MatIcon,
    MatIconButton,
    MatStepper,
    MatStep,
    MatButton,
    MatStepperNext,
    MatStepperPrevious,
  ],
  templateUrl: './tissue-analysis.component.html',
  styleUrl: './tissue-analysis.component.scss',
})
export class TissueAnalysisComponent {
  tissue = inject(TissueExperimentService);
  protected readonly analysis = inject(AnalysisService);
  private state = inject(UrlStateService);
  private lottieService = inject(LottieService);
  private fb = inject(FormBuilder);
  private darkService = inject(DarkService);
  readonly isPhone = inject(PhoneService).isPhone;

  readonly closed = output<{ status: 'finished' | 'premature' }>();
  readonly status = input.required<'open' | 'closed'>();

  readonly summaries = computed(() => this.tissue.summaries.value()?.summaries || []);
  readonly experiment = linkedSignal(() => this.summaries().at(0));

  readonly tissuesMap = computed(() => this.experiment()?.tissuesMap || {});
  readonly availableTissues = linkedSignal(() => Object.keys(this.tissuesMap()).sort());
  // Emptied whenever the experiment's tissues change.
  readonly selectedTissues = linkedSignal<Record<string, unknown>, string[]>({
    source: this.tissuesMap,
    computation: () => [],
  });

  // A phone's data step (spec 034, T032): the lists one above the other, each
  // a long list's first rows and "N more rows".
  readonly previewRows = PREVIEW_ROWS;
  readonly allAvailable = signal(false);
  readonly allSelected = signal(false);

  /** A list as shown: on a phone, its first rows unless all are asked for. */
  shown(list: string[], all: boolean): string[] {
    return this.isPhone() && !all ? firstRows(list) : list;
  }

  moreRows(count: number, all: boolean): string {
    return moreRowsLabel(count, all);
  }

  /**
   * On a phone a finger drags a tissue after a press and hold, so it can scroll
   * the form across the lists; a tap still moves it, as a click does. A mouse
   * drags at once, at any width.
   */
  readonly dragDelay = computed(() => (this.isPhone() ? { touch: 400, mouse: 0 } : 0));

  readonly lottieCanvas = viewChild<ElementRef<HTMLCanvasElement>>('lottie');
  readonly theme = computed(() => (this.darkService.isDark() ? 'dark' : 'light'));

  selectTissuesControl: FormControl<string[]>;

  constructor() {
    this.selectTissuesControl = this.fb.nonNullable.control<string[]>(
      [],
      (selected: AbstractControl<string[]>) =>
        selected.value.length === 0 ? { invalid: true } : null
    );
    effect(() => this.selectTissuesControl.setValue(this.selectedTissues()));

    effect(() => {
      const [theme, analysisLaunched, analysisAvailable] = [
        this.theme(),
        this.analysisLaunched(),
        this.analysisAvailable(),
      ];
      if (analysisLaunched && this.lottie) {
        this.lottie.load({
          src: `assets/animations/${theme}/${analysisAvailable ? 'success' : 'loader'}-animation.json`,
          loop: !analysisAvailable,
          autoplay: true,
        });
      }
    });

    effect(() => {
      // Kept synchronous so a rejection cannot vanish. Signals read before
      // the first await are still tracked, because an async function runs
      // synchronously up to that point.
      void (async () => {
        const canvas = this.lottieCanvas();
        if (!canvas) return;
        this.lottie = await this.lottieService.buildLottie({
          renderConfig: {
            autoResize: true,
            freezeOnOffscreen: true,
          },
          autoplay: true,
          loop: true,
          canvas: canvas.nativeElement,
          src: `assets/animations/${this.theme()}/loader-animation.json`,
        });
      })().catch((error) => console.error('Could not build animation', error));
    });

    effect(() => {
      // Read when it fires, as before: once set it is never unset.
      if (this.status() === 'open' && this.lottie) setTimeout(() => this.lottie?.play(), 800);
    });
  }

  readonly interval = signal<ReturnType<typeof setInterval> | undefined>(undefined);
  /**
   * Tissues placed by dragging, which are already where the pointer left them
   * and so do not slide in. Each leaves the set only when it moves again:
   * leaving earlier would restart the slide on a box standing still.
   */
  readonly dropped = signal<ReadonlySet<string>>(new Set());

  private settle(tissue: string) {
    if (!this.dropped().has(tissue)) return;
    const next = new Set(this.dropped());
    next.delete(tissue);
    this.dropped.set(next);
  }

  /** The two lists, told apart by the lists themselves rather than their data. */
  private readonly availableList = viewChild<CdkDropList<string[]>>('availableList');

  addOne() {
    const availableTissues = this.availableTissues();
    const shift = availableTissues.shift();
    if (shift) {
      this.settle(shift);
      this.availableTissues.set([...availableTissues]);
      this.selectedTissues.set([...this.selectedTissues(), shift]);
    } else if (this.interval()) {
      clearInterval(this.interval());
      this.interval.set(undefined);
    }
  }

  removeOne() {
    const selectedTissues = this.selectedTissues();
    const shift = selectedTissues.shift();
    if (shift) {
      this.settle(shift);
      this.selectedTissues.set([...selectedTissues]);
      this.availableTissues.set([...this.availableTissues(), shift]);
    } else if (this.interval()) {
      clearInterval(this.interval());
      this.interval.set(undefined);
    }
  }

  addAll() {
    this.interval.set(setInterval(() => this.addOne(), 20)); // stagger
  }

  removeAll() {
    this.interval.set(setInterval(() => this.removeOne(), 20)); // stagger
  }

  moveRight(tissue: string) {
    this.settle(tissue);
    const from = this.availableTissues();
    const i = from.indexOf(tissue);
    from.splice(i, 1);
    this.availableTissues.set([...from]);

    const to = this.selectedTissues();
    to.splice(Math.min(i, to.length), 0, tissue);
    this.selectedTissues.set([...to]);
  }

  moveLeft(tissue: string) {
    this.settle(tissue);
    const from = this.selectedTissues();
    const i = from.indexOf(tissue);
    from.splice(i, 1);
    this.selectedTissues.set([...from]);

    const to = this.availableTissues();
    to.splice(Math.min(i, to.length), 0, tissue);
    this.availableTissues.set([...to]);
  }

  tooltip(summary: Summary) {
    return `${summary.description} - ${summary.numberOfGenes} Genes - ${summary.timestamp} `;
  }

  /**
   * Through the signals, never in place. CDK's helpers mutate the arrays they
   * are given, and these are the signals' own arrays: the page moved the box,
   * but nothing downstream heard -- the form control stayed invalid, so the
   * stepper would not advance to the analysis after a drag.
   */
  drop(event: CdkDragDrop<string[]>) {
    // Not by comparing data with the signals: the lists are bound to the
    // arrays of the last render, which an "add all" tick can have replaced.
    const fromAvailable = event.previousContainer === this.availableList();
    const toAvailable = event.container === this.availableList();
    const from = [...(fromAvailable ? this.availableTissues() : this.selectedTissues())];
    const tissue = from[event.previousIndex];
    // A phone's list showing its first rows: dropped past them, a tissue would
    // land out of sight, so it lands on the last row shown.
    const shownAll = toAvailable ? this.allAvailable() : this.allSelected();
    const currentIndex =
      this.isPhone() && !shownAll
        ? Math.min(event.currentIndex, PREVIEW_ROWS - 1)
        : event.currentIndex;
    if (event.previousContainer === event.container) {
      moveItemInArray(from, event.previousIndex, currentIndex);
      (toAvailable ? this.availableTissues : this.selectedTissues).set(from);
    } else {
      const to = [...(toAvailable ? this.availableTissues() : this.selectedTissues())];
      transferArrayItem(from, to, event.previousIndex, currentIndex);
      (fromAvailable ? this.availableTissues : this.selectedTissues).set(from);
      (toAvailable ? this.availableTissues : this.selectedTissues).set(to);
    }
    if (tissue !== undefined) this.dropped.set(new Set(this.dropped()).add(tissue));
  }

  lottie?: DotLottie;
  token: string | null = null;

  readonly analysisLaunched = signal(false);
  readonly analysisAvailable = signal(false);
  readonly analysisError = signal<AnalysisFailure | null>(null);

  analyse() {
    // The button is disabled until tissues are chosen, and they are chosen
    // from an experiment's: there is one.
    const experiment = this.experiment();
    if (!experiment) return;
    this.analysisLaunched.set(true);
    this.analysisAvailable.set(false);
    this.analysisError.set(null);
    this.analysis
      .analyseFromUrl(
        this.tissue.getSampleURL(experiment.id, {
          omitNulls: true,
          columns: this.selectedTissues().flatMap((tissue) => this.tissuesMap()[tissue] ?? []),
        })
      )
      .subscribe({
        next: (result) => {
          this.analysisAvailable.set(true);
          this.token = result.summary.token;
          this.closed.emit({ status: 'finished' });
        },
        // Without this the loader spins forever and the reader is never told.
        error: (error: unknown) => {
          this.analysisLaunched.set(false);
          this.analysisError.set(analysisFailure(error));
        },
      });
  }

  loadAnalysis() {
    this.state.analysis.set(this.token);
    this.closed.emit({ status: 'finished' });
  }

  protected readonly Math = Math;
}
