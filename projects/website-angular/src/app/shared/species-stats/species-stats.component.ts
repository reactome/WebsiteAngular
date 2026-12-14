import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  resource,
  signal,
  afterRenderEffect,
  DestroyRef,
} from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { StatsService } from '../../../services/stats.service';
import { PhoneService } from '../../../../../pathway-browser/src/app/shared/phone/phone';
import { classifySiteFailure } from '../../../utils/failure';
import { StateMessageComponent } from '../state-message/state-message.component';
import { stillWaiting } from '../state-message/still-waiting';
import { loadSpeciesStats } from './species-stats-loader';
import {
  fractionOf,
  percentOfMostReactions,
  type Measure,
  type SpeciesCounts,
} from './species-stats-data';

/** Which chart: the statistics page's counts, or the inferred-events page's reactions. */
export type SpeciesStatsView = 'counts' | 'inferred';

function toView(value: string | null | undefined): SpeciesStatsView {
  return value === 'inferred' ? 'inferred' : 'counts';
}

interface Panel {
  readonly measure: Measure;
  readonly label: string;
  /** The panel's colour slot, styled per theme in the stylesheet. */
  readonly slot: number;
}

/**
 * The four counts the R chart draws bars for, in the table's order. Isoforms
 * are in the table only: at most a few hundred, they drew as slivers beside
 * counts in the tens of thousands.
 */
const PANELS: readonly Panel[] = [
  { measure: 'proteins', label: 'Proteins', slot: 1 },
  { measure: 'complexes', label: 'Complexes', slot: 2 },
  { measure: 'reactions', label: 'Reactions', slot: 3 },
  { measure: 'pathways', label: 'Pathways', slot: 4 },
];

const COLUMNS: readonly { measure: Measure; label: string }[] = [
  { measure: 'proteins', label: 'Proteins' },
  { measure: 'isoforms', label: 'Isoforms' },
  { measure: 'complexes', label: 'Complexes' },
  { measure: 'reactions', label: 'Reactions' },
  { measure: 'pathways', label: 'Pathways' },
];

const count = new Intl.NumberFormat('en-US');
const percent = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 1,
  minimumFractionDigits: 1,
});

/** "M. musculus", as the R script shortens a name, for narrow screens. */
function shortName(species: string): string {
  const [genus, ...rest] = species.split(' ');
  return rest.length && genus ? `${genus.charAt(0)}. ${rest.join(' ')}` : species;
}

let nextId = 0;

/**
 * The release's species statistics, drawn on the page: a cladogram of the
 * species beside bars for each, and the same numbers as a table.
 *
 * They were pictures the statistics generator's R script made (girafe and gt
 * HTML in frames, and a PNG): fixed-size, light only, the PNG unreadable to a
 * screen reader and the frames scrolling inside themselves on a narrow screen.
 * Content pages include this as `<reactome-species-stats view="counts">` or
 * `view="inferred"` (content-components.ts).
 */
@Component({
  selector: 'app-species-stats',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StateMessageComponent],
  templateUrl: './species-stats.component.html',
  styleUrl: './species-stats.component.scss',
})
export class SpeciesStatsComponent {
  private readonly http = inject(HttpClient);
  private readonly statsService = inject(StatsService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly view = input<SpeciesStatsView, string | null | undefined>('counts', {
    transform: toView,
  });

  protected readonly id = `species-stats-${++nextId}`;
  protected readonly panels = PANELS;

  /**
   * On a phone, the one count the bars show, chosen above the chart; all four
   * on a wider screen. Four panels side by side left a phone one and a bit,
   * the rest behind a sideways scroll in the chart's box that a reader might
   * never find.
   */
  private readonly isPhone = inject(PhoneService).isPhone;
  protected readonly chosen = signal<Measure>('proteins');
  protected readonly oneAtATime = computed(() => this.isPhone() && this.view() === 'counts');
  protected readonly shown = computed(() =>
    this.oneAtATime() ? PANELS.filter((panel) => panel.measure === this.chosen()) : PANELS
  );
  protected readonly columns = COLUMNS;

  private readonly release = resource({
    loader: async () => {
      const release = await this.statsService.getVersion();
      const base = await this.statsService.getDownloadBaseUrl();
      return { release, stats: await loadSpeciesStats(this.http, `${base}/${release}/stats`) };
    },
  });

  protected readonly waited = stillWaiting(() => this.release.isLoading());
  protected readonly failure = computed(() =>
    this.release.status() === 'error' ? classifySiteFailure(this.release.error()) : null
  );
  protected readonly data = computed(() =>
    this.release.hasValue() ? this.release.value() : undefined
  );

  /**
   * "Release 98 · homologues from PANTHER · September 2026": the R chart's
   * title ("Reactome Version 98, Panther, …"), its date the database's.
   */
  protected readonly subtitle = computed(() => {
    const data = this.data();
    if (!data) return '';
    const date = this.statsService.releaseDate();
    const when = date?.toLocaleDateString('en-US', { year: 'numeric', month: 'long' });
    return [`Release ${data.release}`, 'homologues from PANTHER', when].filter(Boolean).join(' · ');
  });

  protected readonly rows = computed(() => {
    const data = this.data();
    if (!data) return [];
    const percents = percentOfMostReactions(data.stats.rows);
    const largest = (measure: Measure) =>
      Math.max(0, ...data.stats.rows.map((row) => row[measure]));
    return data.stats.rows.map((row, index) => ({
      row,
      short: shortName(row.species),
      percent: percents[index] ?? 0,
      percentText: `${percent.format(percents[index] ?? 0)}%`,
      bars: this.shown().map((panel) => ({
        ...panel,
        fraction: fractionOf(row[panel.measure], largest(panel.measure)),
        text: count.format(row[panel.measure]),
      })),
    }));
  });

  protected readonly tree = computed(() => this.data()?.stats.tree ?? null);

  protected readonly chartLabel = computed(() => {
    const species = this.rows().length;
    const order = this.tree() ? ', ordered and grouped by their evolutionary tree' : '';
    return this.view() === 'inferred'
      ? `Bar chart: the percentage of human reactions inferred for each of ${species} species${order}. The numbers are in the table that follows.`
      : `Bar chart${this.shown().length > 1 ? 's' : ''}: ${this.shown()
          .map((panel) => panel.label.toLowerCase())
          .join(', ')
          .replace(
            /, ([^,]*)$/,
            ' and $1'
          )} for each of ${species} species${order}. The numbers are in the table that follows.`;
  });

  protected format(value: number): string {
    return count.format(value);
  }

  protected isHuman(row: SpeciesCounts): boolean {
    return row.species === 'Homo sapiens';
  }

  protected retry(): void {
    this.statsService.retryVersion();
    this.release.reload();
  }

  /**
   * Whether the chart, and the table, are wider than their boxes (a phone), and
   * so scroll: only then does each take the keyboard's focus, so it can be
   * scrolled without a pointer (WCAG 2.1.1; axe's scrollable-region-focusable).
   */
  protected readonly scrolls = signal({ chart: false, table: false });

  constructor() {
    const host = this.host.nativeElement;
    const overflows = (box: Element | null) => !!box && box.scrollWidth > box.clientWidth + 1;
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            const chart = overflows(host.querySelector('.chart-scroll'));
            const table = overflows(host.querySelector('.table-scroll'));
            const now = this.scrolls();
            if (now.chart !== chart || now.table !== table) this.scrolls.set({ chart, table });
          });
    afterRenderEffect(() => {
      if (!this.data() || !observer) return;
      for (const box of host.querySelectorAll('.chart-scroll, .table-scroll')) {
        observer.observe(box);
        if (box.firstElementChild) observer.observe(box.firstElementChild);
      }
    });
    inject(DestroyRef).onDestroy(() => observer?.disconnect());
  }
}
