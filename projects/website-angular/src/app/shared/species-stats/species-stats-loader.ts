import { HttpClient } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { parseNewick, type NewickNode } from './newick';
import { arrangeSpecies, parseStatsTsv, type Arranged } from './species-stats-data';

/**
 * The copy of the species tree shipped with the site, for a release that did
 * not publish its own (before 98). Byte for byte the statistics generator's
 * (newick.spec.ts holds that).
 */
const BUNDLED_TREE = 'assets/stats/species_tree.nwk';

/** Small files: past this, say so rather than wait (the home page's statistics do the same). */
const LIMIT = 10_000;

const text = (http: HttpClient, url: string) =>
  firstValueFrom(http.get(url, { responseType: 'text' }).pipe(timeout(LIMIT)));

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
 * on the download site (`<base>/<release>/stats`). A failure to get the
 * statistics themselves rejects; the tree only ever falls back.
 */
export async function loadSpeciesStats(http: HttpClient, folder: string): Promise<Arranged> {
  const [counts, tree] = await Promise.all([
    text(http, `${folder}/ordered_release_stats.tsv`),
    loadTree(http, folder),
  ]);
  return arrangeSpecies(parseStatsTsv(counts), tree);
}
