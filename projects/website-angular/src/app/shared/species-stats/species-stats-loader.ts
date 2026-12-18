import { HttpClient } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { parseNewick, type NewickNode } from './newick';
import {
  arrangeSpecies,
  parseInferenceReport,
  parseStatsTsv,
  type Arranged,
  type InferenceReport,
} from './species-stats-data';

/**
 * The copy of the species tree shipped with the site, for a release that did
 * not publish its own (before 98). Byte for byte the statistics generator's
 * topology-only tree (newick.spec.ts holds that).
 */
const BUNDLED_TREE = 'assets/stats/species_tree.nwk';

/** Small files: past this, say so rather than wait (the home page's statistics do the same). */
const LIMIT = 10_000;

const text = (http: HttpClient, url: string) =>
  firstValueFrom(http.get(url, { responseType: 'text' }).pipe(timeout(LIMIT)));

/**
 * The statistics file and the inference report, kept per client and address:
 * the inferred-events page shows the chart and the range sentence, which read
 * the same files. A failure is not kept, so "Try again" asks again.
 */
const kept = new WeakMap<HttpClient, Map<string, Promise<string>>>();
function keptText(http: HttpClient, url: string): Promise<string> {
  let files = kept.get(http);
  if (!files) kept.set(http, (files = new Map<string, Promise<string>>()));
  const known = files.get(url);
  if (known) return known;
  const asked = text(http, url);
  files.set(url, asked);
  asked.catch(() => files.delete(url));
  return asked;
}

/** Lets a file go that arrived but could not be read, so "Try again" asks again. */
function forget(http: HttpClient, url: string): void {
  kept.get(http)?.delete(url);
}

/** A release's species rows, in the file's order, without the tree. */
export async function loadSpeciesCounts(http: HttpClient, folder: string) {
  const url = `${folder}/ordered_release_stats.tsv`;
  const text = await keptText(http, url);
  try {
    return parseStatsTsv(text);
  } catch (error) {
    forget(http, url);
    throw error;
  }
}

/**
 * The release's tree, or the bundled one when the release has none (the
 * download site answers 403 for a file it does not have) or it cannot be read;
 * null when neither can be had, and the rows are shown without a tree.
 */
async function loadTree(http: HttpClient, folder: string): Promise<NewickNode | null> {
  for (const url of [`${folder}/species_tree.nwk`, BUNDLED_TREE]) {
    try {
      return parseNewick(await text(http, url));
    } catch (error) {
      // Missing (older releases) or misread: the next, and the reader is not told.
      console.warn(`No usable species tree at ${url}`, error);
    }
  }
  return null;
}

/**
 * A release's species statistics, ordered and with their tree, from its folder
 * on the download site (`<base>/<release>/stats`), with the species `apart`,
 * if named, set apart from the rest (`arrangeSpecies`). A failure to get the
 * statistics themselves rejects; the tree only ever falls back.
 */
export async function loadSpeciesStats(
  http: HttpClient,
  folder: string,
  apart?: string
): Promise<Arranged> {
  const [counts, tree] = await Promise.all([
    loadSpeciesCounts(http, folder),
    loadTree(http, folder),
  ]);
  return arrangeSpecies(counts, tree, apart);
}

/**
 * The release's inference report (`report_ortho_inference.txt`, from the
 * orthoinference step, published after release 99): each species' eligible
 * human reactions. Null when the release has none (403), or it cannot be read;
 * the charts then leave the percentages of eligible reactions out. Asked for
 * only once the statistics file has the inferred/curated columns, so it never
 * holds up the rest.
 */
export async function loadInferenceReport(
  http: HttpClient,
  folder: string
): Promise<InferenceReport | null> {
  const url = `${folder}/report_ortho_inference.txt`;
  try {
    const report = parseInferenceReport(await keptText(http, url));
    if (!report) {
      forget(http, url);
      console.warn(`No readable line in the inference report at ${url}`);
    }
    return report;
  } catch (error) {
    console.warn(`No usable inference report at ${url}`, error);
    return null;
  }
}
