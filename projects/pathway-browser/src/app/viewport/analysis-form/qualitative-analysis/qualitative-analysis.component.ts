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
import { analysisFailure, type AnalysisFailure } from '../analysis-failure';
import { StateMessageComponent } from '../../../../../../website-angular/src/app/shared/state-message/state-message.component';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { UntilDestroy, untilDestroyed } from '@ngneat/until-destroy';
import { map, skip, switchMap, take } from 'rxjs';
import { AsyncPipe, NgTemplateOutlet } from '@angular/common';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { SafePipe } from '../../../pipes/safe.pipe';
import { AnalysisService } from '../../../services/analysis.service';
import type { DotLottie } from '@lottiefiles/dotlottie-web';
import { UrlStateService } from '../../../services/url-state.service';
import { LottieService } from '../../../services/lottie.service';
import { DarkService } from '../../../services/dark.service';
import { TypeDescriptionComponent } from '../type-description/type-description.component';
import { PhoneService } from '../../../shared/phone/phone';
import { moreRowsLabel, PREVIEW_ROWS } from '../../../shared/phone/more-rows';

const DEFAULT_COLUMN_NAME = 'Genes';

/** The sample lists under `assets/data/analysis-examples/`, by file name, and their labels. */
const EXAMPLES = [
  { id: 'uniprot', label: 'UniProt IDs' },
  { id: 'gene-name', label: 'Gene Name' },
  { id: 'gene-ncbi', label: 'Gene NCBI/Entrez' },
  { id: 'chebi', label: 'ChEBI IDs' },
  { id: 'kegg', label: 'KEGG IDs' },
  { id: 'microarray', label: 'Microarray' },
  { id: 'metabolomics', label: 'Metabolomics' },
  { id: 'cancer-gene-census', label: 'Cancer Gene Census' },
  { id: 'tissue', label: 'Tissue Expression' },
] as const;

/** The table's rows on a phone, in px: the reactome-table default. */
const ROW_HEIGHT = 25;
/** The most rows a phone's table opens to before it scrolls inside itself. */
const MOST_ROWS = 200;

/**
 * The clipboard's text, or undefined where the browser does not let a page read
 * it: no Clipboard API, a permission refused, or a page not in focus.
 */
async function readClipboard(): Promise<string | undefined> {
  try {
    return await navigator.clipboard.readText();
  } catch {
    return undefined;
  }
}

@UntilDestroy()
@Component({
  selector: 'cr-qualitative-analysis',
  imports: [
    StateMessageComponent,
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
    NgTemplateOutlet,
    MatSlideToggle,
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
  readonly isPhone = inject(PhoneService).isPhone;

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

  readonly examples = EXAMPLES;

  // A phone's data step (spec 034, T032): the table the screen's width, its
  // first rows and "N more rows" for a long list, a toolbar with Paste, and the
  // examples as chips under it.

  /** How many rows of data a phone's table shows until "N more rows" is tapped. */
  readonly previewRows = PREVIEW_ROWS;
  /** Whether a phone's table shows all of a long list ("N more rows" tapped). */
  readonly allRows = signal(false);
  moreRows(rows: number): string {
    return moreRowsLabel(rows, this.allRows());
  }

  /**
   * What a phone's Paste could not do, and what to do instead; empty
   * otherwise. Its live region is always drawn, so a change is announced.
   */
  readonly pasteNote = signal('');

  /**
   * A phone's table, as high as the column names and the first rows, or, with
   * all rows asked for, as the list and an empty row to add to it (up to
   * MOST_ROWS, past which the table scrolls inside itself).
   */
  phoneTableHeight(rows: number): number {
    const shown = this.allRows()
      ? Math.min(Math.max(rows + 1, this.previewRows), MOST_ROWS)
      : this.previewRows;
    return (shown + 1) * ROW_HEIGHT;
  }

  /**
   * A phone's Paste: the clipboard's text into the table, as a paste into the
   * table does. Where the browser will not let the page read the clipboard,
   * the first cell is selected and focused instead, for a paste from the
   * phone's own menu, which the table takes as it always has.
   */
  async paste() {
    this.pasteNote.set('');
    const text = await readClipboard();
    if (text === undefined) {
      this.pasteNote.set(
        'This browser did not let the page read the clipboard. Press and hold the selected cell, then choose Paste.'
      );
      this.table().focusForPaste();
      return;
    }
    // Nothing, or no text (a picture): pasting it would blank the first cell.
    if (text === '') {
      this.pasteNote.set('The clipboard holds no text to paste.');
      return;
    }
    this.allRows.set(false);
    this.table().pasteText(text);
  }

  /** A new list: shown from its first rows, with no note on the last paste. */
  private startAfresh() {
    this.pasteNote.set('');
    this.allRows.set(false);
  }

  clear() {
    this.startAfresh();
    this.table().clear();
  }

  loadExample(exampleId: string) {
    this.startAfresh();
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
  /** The canvas the interactors' picture is drawn on, or being drawn on. */
  private interactorsIllustrationDrawing?: HTMLCanvasElement;

  constructor() {
    effect(() => {
      // Kept synchronous so a rejection cannot vanish. Signals read before
      // the first await are still tracked, because an async function runs
      // synchronously up to that point.
      void (async () => {
        if (!this.shown()) return;
        const canvas = this.interactorsIllustrationCanvas();
        // The canvas is the desktop card's alone (spec 034, T033): a window
        // that has been a phone's width has a new one, drawn afresh.
        if (!canvas || this.interactorsIllustrationDrawing === canvas.nativeElement) return;
        this.interactorsIllustrationDrawing = canvas.nativeElement;
        const lottie = await this.lottieService.buildLottie({
          renderConfig: {
            autoResize: true,
            freezeOnOffscreen: true,
          },
          autoplay: false,
          loop: true,
          canvas: canvas.nativeElement,
          src: 'assets/animations/light/interactors-animation.json',
        });
        // Its canvas replaced while this built: the newer one is drawn instead.
        if (this.interactorsIllustrationDrawing !== canvas.nativeElement) {
          lottie.destroy();
          return;
        }
        this.interactorsIllustrationLottie?.destroy();
        this.interactorsIllustrationLottie = lottie;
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
    // A paste from the phone's own menu, after the note on how to make one.
    this.table()
      .dataRowCount$.pipe(skip(1), untilDestroyed(this))
      .subscribe(() => this.pasteNote.set(''));
  }

  uploadFile(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    this.startAfresh();
    this.table().importFile(file, true);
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

  // A phone's options (spec 034, T033): each card's explanation, shown by its
  // "Explanation", and a note on what the analysis will be of.
  readonly projectToHumanExplained = signal(false);
  readonly includeInteractorsExplained = signal(false);

  /** What will be analysed, as the options stand: the list's size and the two options. */
  analysedNote(identifiers: number): string {
    const list = `${identifiers} ${identifiers === 1 ? 'identifier' : 'identifiers'} from your list`;
    const projected = this.projectToHuman()
      ? ', any non-human ones converted to their human equivalents,'
      : ', kept in their own species,';
    const against = this.includeInteractors()
      ? "Reactome's pathways and IntAct interactors"
      : "Reactome's pathways, without interactors";
    return `Will be analysed: ${list}${projected} against ${against}.`;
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
  readonly analysisError = signal<AnalysisFailure | null>(null);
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
          this.analysisError.set(analysisFailure(error));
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
