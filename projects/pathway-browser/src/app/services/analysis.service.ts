import {
  computed,
  effect,
  inject,
  Injectable,
  InjectionToken,
  linkedSignal,
  signal,
  untracked,
  WritableSignal,
} from '@angular/core';
import {
  catchError,
  finalize,
  MonoTypeOperatorFunction,
  Observable,
  of,
  retry,
  switchMap,
  tap,
  throwError,
  timer,
} from 'rxjs';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { environment } from '../../environments/environment';
import type * as Analysis from '../model/analysis.model';
import { UrlStateService } from './url-state.service';
import chroma, { Color, Scale } from 'chroma-js';
import { extract, Style } from 'ngx-reactome-cytoscape-style';
import { rxResource, toObservable } from '@angular/core/rxjs-interop';
import { DarkService } from './dark.service';
import type { Params } from '@angular/router';
import { httpParams } from '../utils/http-params';
import { fieldByName, isDefined, shouldBeScientificFormat } from './utils';
import { Report } from 'reactome-gsa-form';
import { Species } from '../model/graph/species.model';
import { SpeciesService } from './species.service';
import { classifyFailure, type FailureClass } from '../../../../website-angular/src/utils/failure';
type NotFoundIdentifier = Analysis.NotFoundIdentifier;

export interface Pagination extends Params {
  page: number;
  pageSize: number;
}

export type StandardPalette = keyof typeof chroma.brewer;

export type CustomPalette = 'ancient' | 'primary';

export type PaletteName = CustomPalette | StandardPalette;

export type PaletteGroup = 'sequential' | 'diverging' | 'continuous';

/**
 * The palette an analysis type gets when the user has not chosen one.
 *
 * Every type in ANALYSIS_TYPES needs an entry. GSA_STATISTICS had none, and
 * because both lookups in `palette` below carried a `!`, the miss produced an
 * undefined palette instead of an error. Every consumer calls .scale() on it,
 * so one missing entry blanked the diagram, the event hierarchy, the Voronoi
 * view and the results table together -- which is what a PADOG run did.
 * analysis-palette.spec.ts walks ANALYSIS_TYPES so the next added type fails a
 * test rather than a render.
 */
export const TYPE_DEFAULT_PALETTE = new Map<Analysis.Type, PaletteName>([
  ['GSA_REGULATION', 'ancient'],
  // Statistics carry a magnitude with no direction, so a sequential scale, the
  // same as over-representation. Regulation is the signed one and keeps
  // 'ancient'.
  ['GSA_STATISTICS', 'primary'],
  ['GSVA', 'Viridis'],
  ['EXPRESSION', 'Viridis'],
  ['OVERREPRESENTATION', 'primary'],
  ['SPECIES_COMPARISON', 'primary'],
]);

/** Used when a type is not in the map at all -- see `palette` below. */
const FALLBACK_PALETTE: PaletteName = 'primary';

/**
 * Which resource to show when the user has not picked one.
 *
 * Production shows the specific resource, not the pooled TOTAL, and the two do
 * not merely count differently -- they carry different statistics. For the
 * human/mouse species comparison, Macroautophagy is 158 entities at FDR 0.109
 * under TOTAL and 145 at FDR 0.536 under UNIPROT, because TOTAL pools proteins
 * and chemicals and so compares against a different background. Curators read
 * the two sites side by side and reported the difference as a defect.
 *
 * Only when there is exactly one specific resource: with several, which one
 * production favours is not established, and picking arbitrarily would trade a
 * known difference for an unknown one. TOTAL stays the default there.
 */
export function defaultResource(
  summary: readonly { resource: Analysis.Resource }[]
): Analysis.Resource | null {
  const specific = summary
    .map((entry) => entry.resource)
    .filter((resource) => resource !== 'TOTAL');
  return specific.length === 1 ? (specific[0] ?? null) : null;
}

/**
 * The Analysis Service's "not here": 404 for a pathway the analysis did not
 * hit, and 404 or 410 for a result it does not hold. It answers 410 for a
 * result it no longer holds -- results are removed at a release -- and for one
 * it never held, which is the case for a result another Reactome server
 * produced. 404 means the same to a reader.
 */
export function isNotFound(error: unknown): boolean {
  return error instanceof HttpErrorResponse && (error.status === 404 || error.status === 410);
}

/** What the reader is told of a result this server does not hold (see `isNotFound`). */
export const RESULT_GONE =
  'This analysis result is not available on this server. Results are removed when ' +
  'Reactome releases new data, and a result produced elsewhere cannot be opened here. ' +
  'Run the analysis again to see it.';

/** A result the reader asked for that could not be loaded, and its token, to ask again. */
export interface ResultLoadFailure {
  /** `not-found` for a result not on this server; otherwise the shared words' class. */
  situation: FailureClass;
  /** Null only if the address had already lost it: there is then nothing to ask again for. */
  token: string | null;
}

/**
 * Why a result could not be loaded (spec 038, contracts/messages.md): a result
 * not held here, or a service unavailable, slow or failing, each said in the
 * site's shared words rather than one "could not be loaded" for every cause.
 */
export function resultLoadFailure(error: unknown, token: string | null): ResultLoadFailure {
  return { situation: isNotFound(error) ? 'not-found' : classifyFailure(error), token };
}

/** A scale's colour for no value, which chroma-js has and @types/chroma-js leaves out. */
interface NoDataScale {
  nodata(color: string | Color): unknown;
}

function hasNoData(scale: Scale): scale is Scale & NoDataScale {
  return typeof fieldByName(scale, 'nodata') === 'function';
}

export class PaletteSummary {
  lightColors: Color[];
  darkColors: Color[];
  scale: Scale;
  n = -1;
  isDark = false;
  padding = 0;
  private _domain: [number, number] = [0, 1];

  constructor(data: StandardPalette | string[]) {
    if (typeof data === 'string') {
      this.padding = 0.1;
      this.scale = chroma.scale(data).padding(this.padding);
      this.lightColors = this.scale.colors(20).map((s) => chroma(s));
    } else {
      // Different functions being called, though same name according to typescript
      this.scale = chroma.scale(data);
      this.lightColors = data.map((s) => chroma(s));
    }

    this.darkColors = this.lightColors.map((color) => {
      const [h, s, l] = color.hsl();
      return chroma.hsl(h, s, 1 - l);
    });
    this.scale.mode('oklab');
  }

  noData(color: string | chroma.Color) {
    if (hasNoData(this.scale)) this.scale.nodata(color);
    return this;
  }

  domain(min: number, max: number) {
    this._domain = [min, max];
    this.scale = this.scale.domain(this._domain);
    return this;
  }

  classes(n: number) {
    this.scale = this.scale.classes(n);
    this.n = n;
    return this;
  }

  getCssGradient(direction: 'top' | 'bottom' | 'left' | 'right') {
    return this.n === -1
      ? `linear-gradient(to ${direction} in oklab, ${this.colors.join(', ')})`
      : `linear-gradient(to ${direction} in oklab, ${this.scale
          .colors(this.n)
          .map((c, i) => `${c} ${(i / this.n) * 100}%, ${c} ${((i + 1) / this.n) * 100}%`)
          .join(', ')})`;
  }

  get verticalGradient(): string {
    return this.getCssGradient('top');
  }

  get horizontalGradient(): string {
    return this.getCssGradient('right');
  }

  getSvgGradient(id: string, direction: 'top' | 'bottom' | 'left' | 'right') {
    // Map direction to SVG coords
    const dirMap: Record<typeof direction, [string, string, string, string]> = {
      top: ['0%', '100%', '0%', '0%'], // bottom → top
      bottom: ['0%', '0%', '0%', '100%'], // top → bottom
      left: ['100%', '0%', '0%', '0%'], // right → left
      right: ['0%', '0%', '100%', '0%'], // left → right
    };

    const [x1, y1, x2, y2] = dirMap[direction];

    let stops: string;

    if (this.n === -1) {
      // Simple gradient: evenly spaced stops
      stops = this.colors
        .map((c, i) => {
          const offset = (i / (this.colors.length - 1)) * 100;
          return `<stop offset="${offset}%" stop-color="${c.hex()}" />`;
        })
        .join('\n');
    } else {
      // Quantized gradient: each color has a "band"
      stops = this.scale
        .colors(this.n)
        .map((c: string, i: number) => {
          const start = (i / this.n) * 100;
          const end = ((i + 1) / this.n) * 100;
          return `
        <stop offset="${start}%" stop-color="${c}" />
        <stop offset="${end}%" stop-color="${c}" />
      `;
        })
        .join('\n');
    }

    return `
    <linearGradient id="${id}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">
      ${stops}
    </linearGradient>
  `;
  }

  get colors() {
    return this.isDark ? this.darkColors : this.lightColors;
  }

  get domainRange() {
    return [...this._domain];
  }

  set dark(isDark: boolean) {
    this.isDark = isDark;
    this.scale = chroma
      .scale(this.colors)
      .mode('oklab')
      .padding(this.padding)
      .domain(this._domain)
      .classes(this.n); // ALWAYS put classes after domain otherwise create bugs https://github.com/gka/chroma.js/issues/371
  }
}

export type Examples = 'uniprot' | 'microarray' | 'cancer-gene-census' | 'extreme';

/**
 * The element whose custom properties are the site's colour tokens: the
 * analysis palette reads them from here. `document.body` on the site; an
 * embedded diagram (spec 009) provides its own host, since the partner's body
 * has none of our tokens.
 */
export const STYLE_ROOT = new InjectionToken<HTMLElement>('STYLE_ROOT', {
  providedIn: 'root',
  factory: () => document.body,
});

@Injectable({
  providedIn: 'root',
})
export class AnalysisService {
  private http: HttpClient = inject(HttpClient);
  private state: UrlStateService = inject(UrlStateService);
  private darkS: DarkService = inject(DarkService);
  private speciesService: SpeciesService = inject(SpeciesService);
  style: Style = new Style(inject(STYLE_ROOT));

  /** The palette drawn when no other can be: 'primary' in paletteOptions. */
  private readonly primaryPalette = new PaletteSummary([
    extract(this.style.properties.global.primaryContainer),
    extract(this.style.properties.global.primary),
  ]);

  paletteOptions: Map<PaletteName, PaletteSummary> = new Map(
    (
      [
        ...Object.keys(chroma.brewer)
          .filter((name) => name.toLowerCase() !== name)
          .map(
            (name) =>
              [name, new PaletteSummary(name as StandardPalette)] as [
                StandardPalette,
                PaletteSummary,
              ]
          ),
        [
          'ancient',
          new PaletteSummary(['#1532b3', extract(this.style.properties.global.surface), '#e5e61d']),
        ],
        ['primary', this.primaryPalette],
      ] as [PaletteName, PaletteSummary][]
    ).map(([key, palette]) => [
      key,
      palette.noData(extract(this.style.properties.analysis.notFound)),
    ])
  );

  // Use primary palette if we have expression values, or the normal palette if we just represent FDR anyway
  readonly fdrPalette = computed(() =>
    this.type() !== 'OVERREPRESENTATION' && this.type() !== 'SPECIES_COMPARISON'
      ? new PaletteSummary([
          extract(this.style.properties.global.primaryContainer),
          extract(this.style.properties.global.primary),
        ])
          .domain(this.state.significance(), 0)
          .noData(extract(this.style.properties.analysis.notFound))
      : this.palette()
  );

  readonly palette: WritableSignal<PaletteSummary> = linkedSignal({
    source: () => ({ palette: this.state.palette(), type: this.type() }),
    computation: ({ palette, type }) => {
      // Fall back rather than assert. Callers do `palette().scale(...)`, so an
      // undefined palette is not a missing colour scheme -- it throws and takes
      // the whole render with it. A type the backend adds before we know about
      // it should draw in the default colours instead.
      const chosen = palette ?? TYPE_DEFAULT_PALETTE.get(type ?? 'OVERREPRESENTATION');
      // 'primary' is built unconditionally in paletteOptions above: this last
      // one is what its entry holds (`noData` answers the palette it is given).
      return this.paletteOptions.get(chosen ?? FALLBACK_PALETTE) ?? this.primaryPalette;
    },
  });

  paletteGroups: { name: PaletteGroup; palettes: PaletteName[]; valid: boolean }[] = [
    {
      name: 'sequential',
      valid: false,
      palettes: [
        'primary',
        // 'Greys',
        // 'Purples',
        // 'Blues', 'Greens', 'Oranges', 'Reds',
        // 'BuPu',
        'RdPu',
        // 'PuRd',
        // 'GnBu', 'YlGnBu', 'PuBu',
        // 'PuBuGn',
        'BuGn',
        // 'YlGn',
        // 'YlOrBr',
        'OrRd',
        // 'YlOrRd',
      ],
    },
    {
      name: 'diverging',
      valid: true,
      palettes: [
        'RdYlGn',
        // 'RdYlBu',
        // 'RdGy',
        'RdBu',
        // 'PuOr',
        // 'PRGn',
        'PiYG',
        // 'BrBG',
        'ancient',
      ],
    },
    { name: 'continuous', valid: false, palettes: ['Spectral', 'Viridis'] },
  ];

  private readonly _loadFailure = signal<ResultLoadFailure | null>(null);
  /** Why the last result the reader asked for could not be shown, if it could not. */
  readonly loadFailure = this._loadFailure.asReadonly();
  /** Whether that failure was a result not on this server (see `isNotFound`). */
  readonly loadFailureGone = computed(() => this._loadFailure()?.situation === 'not-found');

  dismissLoadFailure(): void {
    this._loadFailure.set(null);
  }

  /** "Try again": asks for the result that could not be loaded once more, in place. */
  retryLoad(): void {
    const token = this._loadFailure()?.token;
    if (token) this.state.analysis.set(token);
  }

  resultResource = rxResource({
    params: () => ({
      token: this.state.analysis(),
      resource: this.state.resourceFilter(),
      species: this.state.speciesFilter(),
    }),
    stream: ({ params }) => {
      //console.log("Loading ", params, previous)
      return params.token
        ? this.loadAnalysis(params.token, {
            resource: params.resource || undefined,
            species: params.species.join(','),
          })
        : // NG0991: a resource stream must emit; EMPTY completes empty.
          of(undefined);
    },
  });

  // Avoid resetting to undefined while waiting for loading
  readonly result = linkedSignal<Analysis.Result | undefined, Analysis.Result | undefined>({
    source: this.resultResource.value,
    computation: (source, previous) => {
      return (
        source ||
        (this.state.analysis()
          ? previous?.value // If source is null but we have a token, it means we are just loading the data, so we keep the previous
          : undefined)
      );
    },
  });

  // The service sends the token URL-encoded ("...%3D") and an address opened
  // from a link holds it decoded ("...="): compared as sent, they never matched
  // and the Analyze button spun for as long as the page was open.
  readonly isLoading = linkedSignal(
    () => decodedToken(this.result()?.summary.token) !== decodedToken(this.state.analysis())
  );

  /**
   * Whether the result on show is the one the address will settle on: no
   * token, or the token's result loaded for the resource it will stay on.
   *
   * Loaded is not enough. A result holding one resource besides TOTAL is shown
   * for that resource, which the effect below sets only once the first result
   * has said what it holds, so a second load follows the first -- and `result`
   * keeps the first while it runs. A figure captured in between is coloured for
   * TOTAL, not for what the browser shows (the render page waits on this).
   */
  readonly settled = computed(() => {
    if (!this.state.analysis()) return true;
    if (this.resultResource.isLoading() || this.isLoading() || !this.result()) return false;
    return this.state.resourceFilter() !== null || defaultResource(this.resourceOptions()) === null;
  });

  readonly pathwayStIdToData = computed(
    () => new Map<string, Analysis.Pathway>(this.result()?.pathways.map((p) => [p.stId, p]))
  );

  result$ = toObservable(this.result);

  readonly summary = computed(() => this.result()?.summary);
  /**
   * None of the identifiers submitted was recognised: some were not found, and
   * no pathway was hit under any resource (TOTAL included). A result filtered
   * to one resource can hit nothing while another holds hits, so the resources
   * are read, not `pathwaysFound`. It used to show an empty table "0 of 0" and
   * a folded "Identifiers not found", the reader left to find the cause.
   */
  readonly nothingRecognised = computed(() => {
    const result = this.result();
    return (
      !!result &&
      result.identifiersNotFound > 0 &&
      result.resourceSummary.every((resource) => resource.pathways === 0)
    );
  });
  readonly hasInteractors = computed(() => this.summary()?.interactors === true);
  readonly hasPValues = computed(() => this.result()?.summary.type !== 'GSVA');
  readonly type = computed(() => this.summary()?.type as Analysis.Type | undefined);
  readonly species = computed(() =>
    this.speciesService
      .allShortenSpecies()
      ?.find((species) => species.dbId === this.result()?.summary.species)
  );
  readonly isGSARegulation = computed(() => this.type() === 'GSA_REGULATION');
  readonly isGSA = computed(() => this.type() === 'GSA_REGULATION' || this.type() === 'GSVA');
  readonly gsaReportsRequired = signal(false);
  readonly gsaReports = signal<Report[] | undefined>(undefined);

  /**
   * Expression values from the running analysis, keyed by every identifier the
   * molecule is known by (its own id and everything it mapped to).
   *
   * One request per pathway, shared by everything that needs to put a value
   * against a molecule -- the object tree does it per row and the results tab
   * per selection, and neither should be issuing its own.
   */
  private readonly foundForExpression = rxResource({
    params: () => {
      const token = this.state.analysis();
      const pathway = this.state.pathwayId();
      const resource = this.state.resourceFilter();
      return token && pathway ? { token, pathway, resource } : undefined;
    },
    stream: ({ params }) =>
      this.foundEntities(params.pathway, params.token, params.resource ?? undefined),
  });

  readonly expressionByIdentifier = computed<Map<string, number[]>>(() => {
    const map = new Map<string, number[]>();
    // value() throws while the request is in error.
    const found = this.foundForExpression.hasValue() ? this.foundForExpression.value() : undefined;
    for (const entity of found?.entities ?? []) {
      const exp = entity.exp.map(Number).filter((value) => Number.isFinite(value));
      if (!exp.length) continue;
      const mapped = entity.mapsTo.flatMap((m) => m.ids);
      for (const id of [entity.id, ...mapped]) {
        if (id) map.set(String(id).toUpperCase(), exp);
      }
    }
    return map;
  });

  /** Every sample's expression for the first of these identifiers that is known. */
  expressionFor(identifiers: (string | undefined)[]): number[] | undefined {
    const values = this.expressionByIdentifier();
    if (!values.size) return undefined;
    for (const identifier of identifiers) {
      if (!identifier) continue;
      const exp = values.get(String(identifier).toUpperCase());
      if (exp?.length) return exp;
    }
    return undefined;
  }

  readonly samples = computed(() => this.result()?.expression.columnNames || []);
  readonly sampleIndex = linkedSignal({
    source: () => ({ result: this.result(), sample: this.state.sample() }),
    computation: ({ result, sample }) =>
      Math.max(
        // Avoid -1 value from indexOf
        (result && sample && result.expression.columnNames.indexOf(sample)) || 0,
        0
      ),
  });

  readonly expressionScientificFormat = computed(() => {
    const result = this.result();
    const expressions = result?.expression;
    if (!result || !expressions) return false;
    return shouldBeScientificFormat(
      [
        expressions.min,
        expressions.max,
        result.pathways.at(0)?.entities.exp.at(0),
        result.pathways.at(-1)?.entities.exp.at(-1),
      ].filter(isDefined)
    );
  });

  resourceFilter = this.state.resourceFilter;
  readonly resourceOptions = computed(() => this.result()?.resourceSummary || []);
  readonly resourceFilterActive = computed(
    () => this.state.resourceFilter() !== null && this.state.resourceFilter() !== 'TOTAL'
  );
  readonly speciesOptions = computed(() => this.result()?.speciesSummary || []);
  readonly speciesFilterActive = computed(() => this.state.speciesFilter().length !== 0);

  constructor() {
    effect(() => {
      [...this.paletteOptions.values()].forEach((summary) => (summary.dark = this.darkS.isDark()));
    });
    // A token that cannot be loaded is removed from the address, as before, but
    // no longer silently: the reader is told why their result did not appear.
    effect(() => {
      const error = this.resultResource.error();
      if (!error) return;
      console.warn('Analysis result could not be loaded', error);
      this._loadFailure.set(resultLoadFailure(error, untracked(this.state.analysis)));
      this.state.analysis.set(null);
    });
    // Any new result supersedes the message about the last one.
    effect(() => this.state.analysis() && this._loadFailure.set(null));

    // Match what production shows. Setting the filter refetches against that
    // resource, and the guard makes this run once: on the second pass the
    // filter is no longer null. A resource the user picks by hand is never
    // overridden.
    //
    // From the token's own result only. `result` keeps the previous token's
    // while the next one loads, and a default read from that was the previous
    // result's: a result holding UNIPROT, then one holding only TOTAL, coloured
    // the second for UNIPROT (spec 018, research R2 audit 6).
    effect(() => {
      if (this.state.resourceFilter() !== null) return;
      if (decodedToken(this.result()?.summary.token) !== decodedToken(this.state.analysis()))
        return;
      const resource = defaultResource(this.resourceOptions());
      if (resource) this.state.resourceFilter.set(resource);
    });

    effect(() => {
      const result = this.result();
      //console.log('Result updated', result)
      if (!result) return;
      const validGroups: Set<PaletteGroup> = new Set();
      if (result.summary.type === 'GSA_REGULATION') {
        validGroups.add('diverging');
      } else if (result.summary.type === 'GSVA') {
        validGroups.add('sequential');
        validGroups.add('continuous');
      } else if (result.summary.type === 'EXPRESSION') {
        // validGroups.add('diverging')
        validGroups.add('sequential');
        validGroups.add('continuous');
      } else if (
        result.summary.type === 'OVERREPRESENTATION' ||
        result.summary.type === 'GSA_STATISTICS'
      ) {
        validGroups.add('sequential');
      } else if (result.summary.type === 'SPECIES_COMPARISON') {
        validGroups.add('sequential');
      }

      this.state.significance.set(result.summary.type !== 'GSVA' ? 0.05 : 1);

      const palette = this.state.palette();
      if (palette) {
        const isValidPalette = [...validGroups.values()].some((validGroup) =>
          this.paletteGroups.find((group) => group.name === validGroup)?.palettes.includes(palette)
        );
        if (!isValidPalette) this.state.palette.set(null);
      }

      for (const summary of this.paletteOptions.values()) {
        summary.domain(
          result.expression.min === undefined ? this.state.significance() : result.expression.min,
          result.expression.max === undefined ? 0 : result.expression.max
        );
        summary.classes(result.summary.type === 'GSA_REGULATION' ? 5 : -1); // ALWAYS put classes after domain otherwise create bugs https://github.com/gka/chroma.js/issues/371
      }

      // Default to the first sample, but never over one the URL already names:
      // a link to a particular sample should open on that sample. Read
      // untracked so this effect does not depend on what it writes.
      const columns = result.expression.columnNames;
      const requested = untracked(this.state.sample);
      if (!requested || !columns.includes(requested)) {
        this.state.sample.set(columns[0] || null);
      }

      this.paletteGroups.forEach((group) => (group.valid = validGroups.has(group.name)));
    });
  }

  loadDefaultExample(name: string): Observable<Analysis.Result> {
    return this.http
      .get(`assets/data/analysis-examples/${name}.tsv`, { responseType: 'text' })
      .pipe(switchMap((example) => this.analyse(example, { projectToHuman: true }, false)));
  }

  private clearFilters() {
    this.state.minExpressionFilter.set(undefined);
    this.state.maxExpressionFilter.set(undefined);
    this.state.fdrFilter.set(undefined);
    this.state.gsaFilter.set([]);
    this.state.pathwayMinSizeFilter.set(undefined);
    this.state.pathwayMaxSizeFilter.set(undefined);
    this.state.includeGrouping.set(undefined);
    this.state.includeDisease.set(undefined);
  }

  clearAnalysis() {
    // this.result = undefined;
    this.state.analysis.set(null);
    this.state.sample.set(null);
    this.clearFilters();
  }

  /**
   * Seconds until a busy analysis service is asked again, while waiting to;
   * undefined otherwise. Set by retryWhenBusy, for the form to say so.
   */
  readonly busyRetry = signal<number | undefined>(undefined);

  analyse(
    data: string,
    params?: Analysis.RequestParameters,
    clearFilters = true
  ): Observable<Analysis.Result> {
    this.isLoading.set(true);
    return this.http
      .post<Analysis.Result>(
        `${environment.host}/AnalysisService/identifiers/${params?.projectToHuman ? 'projection' : ''}`,
        data,
        { params: httpParams(params) }
      )
      .pipe(
        retryWhenBusy((seconds) => this.busyRetry.set(seconds)),
        tap((result) => this.result.set(result)),
        tap((result) => this.resultResource.set(result)),
        tap((_result) => clearFilters && this.clearFilters()),
        tap((result) => this.state.analysis.set(result.summary.token))
      );
  }

  analyseSpecies(
    species: Species,
    params?: Analysis.RequestParameters,
    clearFilters = true
  ): Observable<Analysis.Result> {
    this.isLoading.set(true);
    return this.http
      .get<Analysis.Result>(
        `${environment.host}/AnalysisService/species/homoSapiens/${species.dbId}`,
        { params: httpParams(params) }
      )
      .pipe(
        retryWhenBusy((seconds) => this.busyRetry.set(seconds)),
        tap((result) => this.result.set(result)),
        tap((result) => this.resultResource.set(result)),
        tap((_result) => clearFilters && this.clearFilters()),
        tap((result) => this.state.analysis.set(result.summary.token))
      );
  }

  analyseFromUrl(
    url: string,
    params?: Analysis.RequestParameters,
    clearFilters = true
  ): Observable<Analysis.Result> {
    this.isLoading.set(true);
    return this.http
      .post<Analysis.Result>(
        `${environment.host}/AnalysisService/identifiers/url${params?.projectToHuman ? '/projection' : ''}`,
        url,
        { params: httpParams(params) }
      )
      .pipe(
        retryWhenBusy((seconds) => this.busyRetry.set(seconds)),
        tap((result) => this.result.set(result)),
        tap((result) => this.resultResource.set(result)),
        tap((_result) => clearFilters && this.clearFilters()),
        tap((result) => this.state.analysis.set(result.summary.token))
      );
  }

  loadAnalysis(token?: string, params?: Analysis.RequestParameters): Observable<Analysis.Result> {
    return this.http.get<Analysis.Result>(
      `${environment.host}/AnalysisService/token/${token || this.state.analysis()}`,
      { params: httpParams(params) }
    );
  }

  /**
   * How many of the submitted identifiers were found, and how many nowhere:
   * the analysis gateway's count (spec 034), made on the server. The phone
   * once downloaded the whole identifier mapping to count it, a file that
   * grows with every identifier found and everything it maps to.
   */
  identifierCounts(
    token: string,
    resource: Analysis.Resource = 'TOTAL'
  ): Observable<Analysis.IdentifierCounts> {
    return this.http.get<Analysis.IdentifierCounts>(
      `${environment.host}/AnalysisService/token/${token}/counts/${resource}`
    );
  }

  foundEntities(
    pathway: string,
    token?: string,
    // Follow whatever resource is being displayed. Pinned to TOTAL, this marked
    // TOTAL entities on the diagram while the results table listed UNIPROT ones,
    // so the highlighting and the numbers described different sets.
    resource: Analysis.Resource = this.state.resourceFilter() ?? 'TOTAL'
  ): Observable<Analysis.FoundEntities> {
    return this.http
      .get<Analysis.FoundEntities>(
        `${environment.host}/AnalysisService/token/${token || this.state.analysis()}/found/all/${pathway}`,
        {
          params: { resource },
        }
      )
      .pipe(
        // Anything but "not here" is a failure, which an empty answer would
        // draw as an analysis that hit nothing in this pathway.
        catchError((error: unknown) =>
          isNotFound(error)
            ? of({
                pathway,
                foundEntities: 0,
                foundInteractors: 0,
                expNames: [],
                entities: [],
                interactors: [],
                resources: [resource],
              })
            : throwError(() => error)
        )
      );
  }

  pathwaysResults(
    pathwayIds: number[] | string[],
    token?: string,
    // Follow whatever resource is being displayed. Pinned to TOTAL, this marked
    // TOTAL entities on the diagram while the results table listed UNIPROT ones,
    // so the highlighting and the numbers described different sets.
    resource: Analysis.Resource = this.state.resourceFilter() ?? 'TOTAL'
  ): Observable<Analysis.Pathway[]> {
    if (pathwayIds.length === 0) return of([]);
    return this.http
      .post<Analysis.Pathway[]>(
        `${environment.host}/AnalysisService/token/${token || this.state.analysis()}/filter/pathways`,
        pathwayIds.join(','),
        {
          params: { resource },
        }
      )
      .pipe(catchError((error: unknown) => (isNotFound(error) ? of([]) : throwError(() => error))));
  }

  getHitReactions(pathwayId: string, token: string, params?: Analysis.RequestParameters) {
    if (!pathwayId || !token) return of([]);
    return this.http.get<number[]>(
      `${environment.host}/AnalysisService/token/${token}/reactions/${pathwayId}`,
      { params: httpParams(params) }
    );
  }

  // Not Found

  readonly notFoundPagination = signal<Pagination>({ page: 1, pageSize: 40 });

  notFoundIdentifiersResource = rxResource({
    params: () => ({ token: this.state.analysis(), pagination: this.notFoundPagination() }),
    stream: ({ params }) =>
      params.token ? this.notFound(params.token, params.pagination) : of([]),
  });

  notFound(token: string, pagination: Pagination): Observable<NotFoundIdentifier[]> {
    return this.http.get<NotFoundIdentifier[]>(
      `${environment.host}/AnalysisService/token/${token}/notFound`,
      {
        params: pagination,
      }
    );
  }
}

/**
 * A token in one form whichever way it arrived; null for none. Decoded, and
 * without base64's "=" padding, which the service adds back to a token sent
 * without it -- an old fragment link's lost it -- so the two would differ.
 */
export function decodedToken(token: string | null | undefined): string | null {
  if (!token) return null;
  let decoded = token;
  try {
    decoded = decodeURIComponent(token);
  } catch {
    // Not percent-encoded after all: a lone "%" in it.
  }
  return decoded.replace(/=+$/, '');
}

/**
 * Waits as long as a busy analysis service asks -- a 503 with Retry-After,
 * which the analysis gateway answers when its queue is full (spec 010 Story
 * 6) -- and asks once more, telling `onWait` how long so the reader can be
 * told. Anything else, a wait it does not name or that is unreasonably long,
 * or a second 503, is the caller's failure to report.
 */
export function retryWhenBusy<T>(
  onWait: (seconds: number | undefined) => void
): MonoTypeOperatorFunction<T> {
  return (source) =>
    source.pipe(
      retry({
        count: 1,
        delay: (error: unknown) => {
          const named =
            error instanceof HttpErrorResponse && error.status === 503
              ? error.headers.get('Retry-After')
              : null;
          const seconds = named === null || named.trim() === '' ? NaN : Number(named);
          if (!Number.isInteger(seconds) || seconds < 0 || seconds > 120)
            return throwError(() => error);
          onWait(seconds);
          return timer(seconds * 1000).pipe(tap(() => onWait(undefined)));
        },
      }),
      finalize(() => onWait(undefined))
    );
}
