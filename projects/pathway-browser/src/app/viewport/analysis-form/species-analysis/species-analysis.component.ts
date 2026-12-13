import {
  Component,
  computed,
  effect,
  ElementRef,
  input,
  output,
  signal,
  viewChild,
  inject,
} from '@angular/core';
import { MatStep, MatStepper, MatStepperNext, MatStepperPrevious } from '@angular/material/stepper';
import { MatButton } from '@angular/material/button';
import type { DotLottie } from '@lottiefiles/dotlottie-web';
import { MatIcon } from '@angular/material/icon';
import { UrlStateService } from '../../../services/url-state.service';
import { AnalysisService } from '../../../services/analysis.service';
import { ListedSpecies } from '../../../model/graph/species.model';
import { SpeciesService } from '../../../services/species.service';
import { FormControl } from '@angular/forms';
import { LottieService } from '../../../services/lottie.service';
import { MatRipple } from '@angular/material/core';
import { MatTooltip } from '@angular/material/tooltip';
import { DarkService } from '../../../services/dark.service';
import { IconService } from '../../../services/icon.service';
import { analysisFailure, type AnalysisFailure } from '../analysis-failure';
import { StateMessageComponent } from '../../../../../../website-angular/src/app/shared/state-message/state-message.component';
import { TypeDescriptionComponent } from '../type-description/type-description.component';
import { PhoneService } from '../../../shared/phone/phone';

@Component({
  selector: 'cr-species-analysis',
  imports: [
    StateMessageComponent,
    TypeDescriptionComponent,
    MatStep,
    MatStepper,
    MatButton,
    MatIcon,
    MatStepperPrevious,
    MatRipple,
    MatStepperNext,
    MatTooltip,
  ],
  templateUrl: './species-analysis.component.html',
  styleUrl: './species-analysis.component.scss',
})
export class SpeciesAnalysisComponent {
  protected readonly analysis = inject(AnalysisService);
  private state = inject(UrlStateService);
  private speciesService = inject(SpeciesService);
  private lottieService = inject(LottieService);
  private darkService = inject(DarkService);
  private iconService = inject(IconService);
  readonly isPhone = inject(PhoneService).isPhone;

  readonly closed = output<{ status: 'finished' | 'premature' }>();
  readonly status = input.required<'open' | 'closed'>();

  readonly lottieCanvas = viewChild<ElementRef<HTMLCanvasElement>>('lottie');

  readonly comparableSpecies = computed(() =>
    (this.speciesService.allShortenSpecies() || []).filter((s) => s.taxId !== '9606')
  );
  readonly selectedSpecies = signal<ListedSpecies | null>(null);
  speciesControl = new FormControl<ListedSpecies | null>(null, (control) =>
    control.getRawValue() !== undefined ? null : { invalid: true }
  );

  toggle(species: ListedSpecies): void {
    this.selectedSpecies.update((s) => (s === species ? null : species));
  }

  readonly theme = computed(() => (this.darkService.isDark() ? 'dark' : 'light'));

  constructor() {
    this.availableSpeciesIcons = new Set(
      this.iconService.getSpeciesIcons().map((icon) => icon.name)
    );
    effect(() => this.speciesControl.setValue(this.selectedSpecies()));
    effect(() => {
      // Kept synchronous so a rejection cannot vanish. Signals read before
      // the first await are still tracked, because an async function runs
      // synchronously up to that point.
      void (async () => {
        const canvas = this.lottieCanvas();
        if (!canvas || this.lottie) return;
        this.lottie = await this.lottieService.buildLottie({
          renderConfig: {
            autoResize: true,
            freezeOnOffscreen: true,
          },
          autoplay: true,
          loop: !this.analysisAvailable(),
          canvas: canvas.nativeElement,
          src: `assets/animations/${this.theme()}/${this.analysisAvailable() ? 'success' : 'loader'}-animation.json`,
        });
      })().catch((error) => console.error('Could not build animation', error));
    });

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
      // Read when it fires, as before: once set it is never unset.
      if (this.status() === 'open' && this.lottie) setTimeout(() => this.lottie?.play(), 800);
    });
  }

  protected readonly Math = Math;

  lottie?: DotLottie;
  token: string | null = null;
  private readonly availableSpeciesIcons = new Set<string>();

  readonly analysisLaunched = signal(false);
  readonly analysisAvailable = signal(false);
  readonly analysisError = signal<AnalysisFailure | null>(null);

  analyse() {
    const species = this.selectedSpecies();
    if (species === null) return;
    this.analysisLaunched.set(true);
    this.analysisAvailable.set(false);
    this.analysisError.set(null);
    this.analysis.analyseSpecies(species).subscribe({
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

  getSpeciesIconName(species: ListedSpecies): string {
    const normalizedTaxId = (species.taxId || '').replace(/\D/g, '');
    return this.availableSpeciesIcons.has(normalizedTaxId)
      ? normalizedTaxId
      : this.speciesService.defaultSpecies.taxId;
  }
}
