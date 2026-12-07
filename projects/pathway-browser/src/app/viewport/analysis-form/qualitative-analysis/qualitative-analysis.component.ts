import {
  AfterViewInit,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
  WritableSignal,
} from '@angular/core';
import {
  MatStep,
  MatStepLabel,
  MatStepper,
  MatStepperNext,
  MatStepperPrevious,
} from '@angular/material/stepper';
import { MatButton } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { ReactomeTableModule, Settings, TableComponent } from 'reactome-table';
import { HttpClient } from '@angular/common/http';
import { describeAnalysisFailure } from '../analysis-failure';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { UntilDestroy, untilDestroyed } from '@ngneat/until-destroy';
import { map, switchMap, take } from 'rxjs';
import { AsyncPipe } from '@angular/common';
import { SafePipe } from '../../../pipes/safe.pipe';
import { AnalysisService } from '../../../services/analysis.service';
import type { DotLottie } from '@lottiefiles/dotlottie-web';
import { UrlStateService } from '../../../services/url-state.service';
import { LottieService } from '../../../services/lottie.service';
import { DarkService } from '../../../services/dark.service';
import { TypeDescriptionComponent } from '../type-description/type-description.component';

const DEFAULT_COLUMN_NAME = 'Genes';

@UntilDestroy()
@Component({
  selector: 'cr-qualitative-analysis',
  imports: [
    TypeDescriptionComponent,
    MatStepper,
    MatStep,
    MatStepLabel,
    MatButton,
    MatIconModule,
    MatStepperNext,
    MatStepperPrevious,
    ReactomeTableModule,
    ReactiveFormsModule,
    AsyncPipe,
    SafePipe,
  ],
  templateUrl: './qualitative-analysis.component.html',
  styleUrl: './qualitative-analysis.component.scss',
})
export class QualitativeAnalysisComponent implements AfterViewInit {
  private http: HttpClient = inject(HttpClient);
  public analysis: AnalysisService = inject(AnalysisService);
  private state: UrlStateService = inject(UrlStateService);
  private lottieService: LottieService = inject(LottieService);
  private darkService: DarkService = inject(DarkService);

  readonly closed = output<{ status: 'finished' | 'premature' }>();
  readonly status = input.required<'open' | 'closed'>();
  /**
   * True once this tab has been shown with the form open, and from then on: the
   * interactors illustration is built then, not at start (spec 034, R6).
   */
  readonly shown = input(false);

  // Drawn unconditionally, in the first step.
  readonly table = viewChild.required<TableComponent>('table');
  readonly data = signal<string[][]>([['']]);
  readonly theme = computed(() => (this.darkService.isDark() ? 'dark' : 'light'));

  settings: Partial<Settings> = {
    renameCols: true,
    renameRows: false,
    addRow: false,
    addColumn: true,
    deleteRow: false,
    deleteCol: false,

    importMapHeaders: false,

    uploadButton: false,
    downloadButton: false,
  };

  loadExample(exampleId: string) {
    this.http
      .get(`assets/data/analysis-examples/${exampleId}.tsv`, { responseType: 'text' })
      .subscribe((res) => {
        this.table().importFileContent({ content: res, type: 'tsv' }, true);
      });
  }

  dataStepForm = new FormControl(null);
  readonly interactorsIllustrationCanvas =
    viewChild<ElementRef<HTMLCanvasElement>>('interactorsIllustration');
  interactorsIllustrationLottie?: DotLottie;

  constructor() {
    effect(() => {
      // Kept synchronous so a rejection cannot vanish. Signals read before
      // the first await are still tracked, because an async function runs
      // synchronously up to that point.
      void (async () => {
        if (!this.shown()) return;
        const canvas = this.interactorsIllustrationCanvas();
        if (!canvas || this.interactorsIllustrationLottie !== undefined) return;
        this.interactorsIllustrationLottie = await this.lottieService.buildLottie({
          renderConfig: {
            autoResize: true,
            freezeOnOffscreen: true,
          },
          autoplay: false,
          loop: true,
          canvas: canvas.nativeElement,
          src: 'assets/animations/light/interactors-animation.json',
        });
      })().catch((error) => console.error('Could not build animation', error));
    });
    effect(() => {
      // Kept synchronous so a rejection cannot vanish. Signals read before
      // the first await are still tracked, because an async function runs
      // synchronously up to that point.
      void (async () => {
        const canvas = this.lottieCanvas();
        if (!canvas || this.lottieEnd !== undefined) return;
        // console.log('Building lottie')
        this.lottieEnd = await this.lottieService.buildLottie({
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
      const [theme, analysisLaunched, analysisAvailable] = [
        this.theme(),
        this.analysisLaunched(),
        this.analysisAvailable(),
      ];
      if (analysisLaunched && this.lottieEnd) {
        this.lottieEnd.load({
          src: `assets/animations/${theme}/${analysisAvailable ? 'success' : 'loader'}-animation.json`,
          loop: !analysisAvailable,
          autoplay: true,
        });
      }
    });

    effect(() => {
      // Read when it fires, as before: once set it is never unset.
      if (this.status() === 'open' && this.lottieEnd) setTimeout(() => this.lottieEnd?.play(), 800);
    });

    effect(() => {
      const theme = this.theme();
      if (this.interactorsIllustrationLottie)
        this.interactorsIllustrationLottie.load({
          src: `assets/animations/${theme}/interactors-animation.json`,
          loop: true,
          autoplay: false,
        });
    });
  }

  ngAfterViewInit(): void {
    this.dataStepForm.setAsyncValidators((_control) =>
      this.table().hasData$.pipe(
        map((hasData) => (hasData ? null : { invalid: true })),
        untilDestroyed(this)
      )
    );
    this.dataStepForm.updateValueAndValidity();
  }

  uploadFile(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (file) this.table().importFile(file, true);
  }

  downloadFile() {
    this.table().exportFile();
  }

  // STEP 2 Options

  readonly projectToHuman = signal(true);
  readonly includeInteractors = signal(false);

  toggle(booleanSignal: WritableSignal<boolean>) {
    booleanSignal.set(!booleanSignal());
  }

  /** Space or Enter on an option card, as on a checkbox: once per press, not per key repeat. */
  toggleByKey(event: Event, booleanSignal: WritableSignal<boolean>) {
    event.preventDefault();
    if ((event as KeyboardEvent).repeat) return;
    this.toggle(booleanSignal);
  }

  projectToHumanIllustration = this.http.get('assets/animations/orthology-animation.svg', {
    responseType: 'text',
  });

  // STEP 3 Analysis
  readonly analysisLaunched = signal(false);
  readonly analysisAvailable = signal(false);
  readonly analysisError = signal<string | null>(null);
  readonly lottieCanvas = viewChild<ElementRef<HTMLCanvasElement>>('lottie');
  lottieEnd?: DotLottie;
  token: string | null = null;

  async launchAnalysis() {
    this.analysisLaunched.set(true);
    this.analysisAvailable.set(false);
    this.analysisError.set(null);
    this.table()
      .cleanData$.pipe(
        take(1),
        switchMap((data) =>
          this.analysis.analyse(this.toPayload(data), {
            projectToHuman: this.projectToHuman(),
            interactors: this.includeInteractors(),
          })
        )
      )
      .subscribe({
        next: (result) => {
          this.analysisAvailable.set(true);
          this.token = result.summary.token;
          this.closed.emit({ status: 'finished' });
        },
        // Without this the loader animation runs forever and the user is never
        // told the analysis failed.
        error: (error: unknown) => {
          this.analysisLaunched.set(false);
          this.analysisError.set(describeAnalysisFailure(error));
        },
      });
  }

  /**
   * The first row carries the column names, and the analysis service reads that
   * line as the sample name. Submitting it blank is what produced an error with
   * nothing to show the user, so name it if the user did not.
   */
  private toPayload(data: string[][]): string {
    const rows = data.map((row) => [...row]);
    const header = rows.at(0);
    if (header && !header[0]?.trim()) header[0] = DEFAULT_COLUMN_NAME;
    return rows.map((row) => row.join('\t')).join('\n');
  }

  displayAnalysis() {
    this.state.analysis.set(this.token);
    this.closed.emit({ status: 'finished' });
  }

  protected readonly Math = Math;
}
