import { effect, inject, Injectable, signal, untracked } from '@angular/core';
import { AnalysisService, decodedToken } from '../../services/analysis.service';
import { PhoneService } from '../../shared/phone/phone';

/** One analysis this phone ran or opened: its token, what to call it, and when. */
export interface RecentAnalysis {
  readonly token: string;
  readonly name: string;
  /** The day it was last opened here, `YYYY-MM-DD`. */
  readonly date: string;
}

/** The one key the list is kept under, in this browser only (spec 034, FR-032). */
export const RECENT_ANALYSES_KEY = 'reactome-recent-analyses';

/** As many as the list keeps, the newest first. */
export const RECENT_ANALYSES_MAX = 10;

/** What a result with no sample name is called: a species comparison has none. */
const TYPE_NAMES: Readonly<Record<string, string>> = {
  OVERREPRESENTATION: 'Pathway enrichment',
  EXPRESSION: 'Expression analysis',
  GSA_REGULATION: 'Quantitative analysis',
  GSA_STATISTICS: 'Quantitative analysis',
  GSVA: 'Quantitative analysis',
  SPECIES_COMPARISON: 'Species comparison',
};

function isRecent(value: unknown): value is RecentAnalysis {
  if (typeof value !== 'object' || value === null) return false;
  const { token, name, date } = value as Record<string, unknown>;
  return typeof token === 'string' && typeof name === 'string' && typeof date === 'string';
}

/**
 * The list as kept, or an empty one: storage that throws, or holds anything
 * but a list of `{ token, name, date }`, is no list.
 */
export function readRecent(): RecentAnalysis[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(RECENT_ANALYSES_KEY) ?? '[]');
    if (!Array.isArray(kept)) return [];
    return kept
      .filter(isRecent)
      .slice(0, RECENT_ANALYSES_MAX)
      .map(({ token, name, date }) => ({ token, name, date }));
  } catch {
    return [];
  }
}

function write(list: readonly RecentAnalysis[]): void {
  try {
    if (list.length) localStorage.setItem(RECENT_ANALYSES_KEY, JSON.stringify(list));
    else localStorage.removeItem(RECENT_ANALYSES_KEY);
  } catch {
    // Storage refused (blocked or full): the list holds for this page only.
  }
}

/**
 * `list` with `analysis` first, any earlier entry for its token dropped (the
 * service's encoded form and an address's decoded one the same token), cut to
 * the most kept.
 */
export function withRecent(
  list: readonly RecentAnalysis[],
  analysis: RecentAnalysis
): RecentAnalysis[] {
  const same = decodedToken(analysis.token);
  return [analysis, ...list.filter(({ token }) => decodedToken(token) !== same)].slice(
    0,
    RECENT_ANALYSES_MAX
  );
}

/** Today in the reader's own calendar, `YYYY-MM-DD`. */
function today(): string {
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/**
 * "Recent analyses on this phone" (spec 034, FR-032): each analysis whose
 * result a phone shows is remembered, its token, its sample's name (or its
 * kind's, for a species comparison) and the day, nothing else, in one key of
 * this browser's storage. A desktop keeps none. The reader clears the list.
 */
@Injectable({ providedIn: 'root' })
export class RecentAnalysesService {
  private readonly analysis = inject(AnalysisService);
  private readonly isPhone = inject(PhoneService).isPhone;

  private readonly kept = signal<RecentAnalysis[]>(readRecent());
  readonly list = this.kept.asReadonly();

  constructor() {
    effect(() => {
      const summary = this.analysis.summary();
      if (!summary?.token || !this.isPhone()) return;
      const name = summary.sampleName?.trim() || TYPE_NAMES[summary.type] || 'Analysis';
      untracked(() => this.remember({ token: summary.token, name, date: today() }));
    });
  }

  private remember(analysis: RecentAnalysis): void {
    const [first] = this.kept();
    if (
      first?.token === analysis.token &&
      first.name === analysis.name &&
      first.date === analysis.date
    )
      return;
    const list = withRecent(this.kept(), analysis);
    this.kept.set(list);
    write(list);
  }

  clear(): void {
    this.kept.set([]);
    write([]);
  }
}
