/**
 * The MI-score as miscore 1.3.14 computes it for the Java ContentService's
 * PSICQUIC queries (spec 033 T009, research-psicquic.md §6): a cluster's
 * method score, type score and publication score, averaged, in single
 * precision, and written with JDK 11's Float.toString.
 *
 * Written for this repository from miscore's behaviour and the published
 * method (Villaveces et al., Database 2015); no miscore source text is
 * copied. Where the code and the paper differ, the code's answer is kept,
 * because it is what readers get today:
 * - **Every step is a float.** Each sum and product is rounded to single
 *   precision as Java's boxed Float arithmetic rounds it; only the logarithms
 *   are taken in double, and their quotient rounded back.
 * - **A term with no parent scores as "unknown" in a but counts under no
 *   category in b**, so an unknown term adds 0.05 to a and nothing to b.
 * - **The ontology is a snapshot of OLS4's first page** for each branch
 *   (50 terms at most), which is what Java receives when it asks for 1,000
 *   (fixtures/psicquic-ontology.json). A term beyond the first page of its
 *   branch is unknown, as it is to Java.
 * - **A term under two parents takes the parent that comes later in a fixed
 *   HashMap order** of the parents, as Java's map is filled.
 */
import { readFileSync } from 'node:fs';
import { JavaHashMap } from '../java-compat/java-hashmap.ts';

const f = Math.fround;

/** The parents' scores and categories (miscore's scoreCategories.properties). */
const METHOD = {
  scores: {
    'MI:0013': 1,
    'MI:0090': 0.66,
    'MI:0254': 0.1,
    'MI:0255': 0.1,
    'MI:0401': 1,
    'MI:0428': 0.33,
    unknown: 0.05,
  },
  categories: {
    'MI:0013': 1,
    'MI:0090': 2,
    'MI:0254': 3,
    'MI:0255': 4,
    'MI:0401': 5,
    'MI:0428': 6,
    unknown: 3,
  },
};
const TYPE = {
  scores: {
    'MI:0208': 0.1,
    'MI:0403': 0.33,
    'MI:0914': 0.33,
    'MI:0915': 0.66,
    'MI:0407': 1,
    unknown: 0.05,
  },
  categories: { 'MI:0208': 1, 'MI:0403': 2, 'MI:0914': 3, 'MI:0915': 3, 'MI:0407': 3, unknown: 1 },
};

/** The order Java puts the parents in: the queried branches, then the type map's three childless parents. */
const METHOD_PARENTS = ['MI:0013', 'MI:0090', 'MI:0254', 'MI:0255', 'MI:0401', 'MI:0428'];
const TYPE_PARENTS = ['MI:0208', 'MI:0407', 'MI:0403', 'MI:0914', 'MI:0915'];

/** The ontology snapshot's branches: each one's descendants, as OLS4's first page gives them. */
export type Ontology = Record<string, string[]>;

/**
 * CategoryScore.setMappingParentTerms: each parent's children map to it, then
 * the parent to itself, parent by parent in the order of Java's HashMap of
 * them, so a later parent wins a child two share.
 */
function parentsOf(ontology: Ontology, parents: string[]): Map<string, string> {
  const ordered = new JavaHashMap<string, string[]>();
  for (const parent of parents) ordered.set(parent, ontology[parent] ?? []);
  const mapping = new Map<string, string>();
  for (const [parent, children] of ordered.entries()) {
    for (const child of children) mapping.set(child, parent);
    mapping.set(parent, parent);
  }
  return mapping;
}

/** CategoryScore.getScore over one cluster's terms, absent ones (null) included. */
function categoryScore(
  terms: (string | null)[],
  table: { scores: Record<string, number>; categories: Record<string, number> },
  mapping: Map<string, string>
): number {
  const score = (term: string) => f(table.scores[term] ?? 0);
  let a = f(0);
  for (const term of terms) a = f(a + score((term !== null && mapping.get(term)) || 'unknown'));

  // The parents in Java's HashMap order, each category's highest score and its term.
  const main = new JavaHashMap<string, number>();
  for (const [term, category] of Object.entries(table.categories)) main.set(term, category);
  const highest = new Map<number, { score: number; term: string; count: number }>();
  const termCount = new Map<string | null, number>();
  for (const [term, category] of main.entries()) {
    termCount.set(term, 0);
    const best = highest.get(category);
    if (!best) highest.set(category, { score: score(term), term, count: 1 });
    else {
      if (score(term) > best.score) Object.assign(best, { score: score(term), term });
      best.count += 1;
    }
  }
  // A term with no parent is counted under null, never under "unknown".
  for (const term of terms) {
    const parent = term === null ? null : (mapping.get(term) ?? null);
    termCount.set(parent, (termCount.get(parent) ?? 0) + 1);
  }

  let b = f(0);
  // Categories in Java's HashMap<Integer> order: ascending, as small ints are.
  for (const category of [...highest.keys()].sort((x, y) => x - y)) {
    const best = highest.get(category);
    if (!best) continue;
    if (best.count === 1) {
      const count = termCount.get(best.term);
      if (count !== undefined) b = f(b + f((count + 1) * best.score));
    } else {
      b = f(b + best.score);
      let c = f(0);
      for (const [term, termCategory] of main.entries())
        if (termCategory === category && termCount.get(term) !== 0)
          c = f(c + f((termCount.get(term) ?? 0) * score(term)));
      b = f(b + c);
    }
  }
  b = f(b + 1);
  a = f(a + 1);
  return f(Math.log(a) / Math.log(b));
}

/** PublicationScore.getScore: 1 past seven publications, else log base 8 of n + 1. */
function publicationScore(count: number): number {
  if (count > 7) return f(1);
  return f(Math.log(f(count + 1)) / Math.log(f(8)));
}

/**
 * A cluster's MI-score, as a float: the method score of its methods, the
 * type score of its types (each listed once per publication of its pair, in
 * the cluster's order), and the publication score of its distinct
 * publications, averaged.
 */
export function miScore(
  pairs: { method: string | null; type: string | null; publications: number }[],
  distinctPublications: number,
  ontology: Ontology
): number {
  const methods: (string | null)[] = [];
  const types: (string | null)[] = [];
  for (const { method, type, publications } of pairs)
    for (let i = 0; i < publications; i += 1) {
      methods.push(method);
      types.push(type);
    }
  const type = categoryScore(types, TYPE, parentsOf(ontology, TYPE_PARENTS));
  const method = categoryScore(methods, METHOD, parentsOf(ontology, METHOD_PARENTS));
  const publication = publicationScore(distinctPublications);
  let a = f(0);
  a = f(a + f(type * 1));
  a = f(a + f(method * 1));
  a = f(a + f(publication * 1));
  return f(a / f(3));
}

/**
 * The ontology terms the MI-score reads: OLS4's first page per branch, as
 * the deployed Java service receives them (T009's snapshot, retaken by
 * snapshot-psicquic-ontology.ts). Read once, on the first query.
 */
let ontology: Ontology | undefined;
export function ontologyTerms(): Ontology {
  if (ontology) return ontology;
  const read: unknown = JSON.parse(
    readFileSync(new URL('fixtures/psicquic-ontology.json', import.meta.url), 'utf8')
  );
  const branches =
    typeof read === 'object' && read !== null && 'branches' in read ? read.branches : null;
  if (typeof branches !== 'object' || branches === null)
    throw new Error('psicquic-ontology.json holds no branches');
  const terms: Ontology = {};
  for (const [branch, children] of Object.entries(branches)) {
    if (!Array.isArray(children) || !children.every((c) => typeof c === 'string'))
      throw new Error(`psicquic-ontology.json: ${branch} is not a list of terms`);
    terms[branch] = children;
  }
  ontology = terms;
  return terms;
}
