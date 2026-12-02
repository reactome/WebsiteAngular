// @vitest-environment node
//
// The MI-score as miscore 1.3.14 computes it for the Java ContentService
// (spec 033 T009, research-psicquic.md §6): for every cluster of every MITAB
// answer T002 recorded, Java's own score, written with JDK 11's
// Float.toString (fixtures/psicquic-scores/, from ClusterProbe.java on the
// deployed jars, with OLS as it served the snapshot's pages that evening).
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { jdk11FloatText } from './java-float.ts';
import { clusterInteractions, pairOf, type Cluster } from './psicquic-cluster.ts';
import { readMitab } from './psicquic-mitab.ts';
import { miScore, type Ontology } from './psicquic-score.ts';

const MITAB = new URL('fixtures/interactors-java/mitab/', import.meta.url);
const SCORES = new URL('fixtures/psicquic-scores/', import.meta.url);
const ONTOLOGY = (
  JSON.parse(readFileSync(new URL('fixtures/psicquic-ontology.json', import.meta.url), 'utf8')) as {
    branches: Ontology;
  }
).branches;

/** The database list each recorded resource's client clusters details on (§7). */
const DATABASES: Record<string, string> = {
  mint: 'uniprotkb,chebi,intact,mint',
  biogrid:
    'uniprotkb,chebi,intact,irefindex,ddbj/embl/genbank,refseq,entrez gene/locuslink,unknown',
};

/** A cluster's score as Java writes it into its miscore confidence. */
const scoreOf = (c: Cluster, ontology: Ontology = ONTOLOGY) =>
  jdk11FloatText(
    miScore(
      [...c.pairs.entries()].map(([key, publications]) => ({
        ...pairOf(key),
        publications: publications.length,
      })),
      c.distinctPublications.size,
      ontology
    )
  );

const CASES = readdirSync(MITAB).flatMap((file) => {
  const name = file.replace('.tsv.gz', '');
  return ['details', 'summary'].map((mode) => ({ name, mode }));
});

describe('miScore, as miscore 1.3.14 scores for the Java service', () => {
  it.each(CASES)('gives Java’s score to every cluster of $name for $mode', ({ name, mode }) => {
    const lines = readMitab(
      gunzipSync(readFileSync(new URL(`${name}.tsv.gz`, MITAB))).toString('utf8')
    );
    const databases = mode === 'details' ? DATABASES[name.split('-')[0] ?? ''] : undefined;
    const java = readFileSync(new URL(`${name}.${mode}.txt`, SCORES), 'utf8')
      .trim()
      .split('\n');
    const ours = clusterInteractions(lines, databases).map((c) => scoreOf(c));
    expect(ours).toHaveLength(java.length);
    const wrong = ours.flatMap((score, i) =>
      score === java[i] ? [] : [`${String(i + 1)}: ${score}, Java ${String(java[i])}`]
    );
    expect(wrong.slice(0, 10)).toEqual([]);
  });

  it('scores a term beyond its branch’s first page as unknown, as Java does', () => {
    // MI:1313 (bioid) is under MI:0013 but past OLS4's first page of 50.
    expect(ONTOLOGY['MI:0013']).toHaveLength(50);
    expect(ONTOLOGY['MI:0013']).not.toContain('MI:1313');
    const one = (method: string) =>
      miScore([{ method, type: 'MI:0915', publications: 1 }], 1, ONTOLOGY);
    expect(one('MI:1313')).toBe(one('MI:9999'));
    expect(one('MI:1313')).not.toBe(one('MI:0013'));
  });
});
