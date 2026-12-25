// @vitest-environment node
//
// Clusters as micluster 1.7.14 makes them for the Java ContentService (spec
// 033 T008, research-psicquic.md §5): for every MITAB answer T002 recorded,
// with a client's database list (details) and with none (summaries), the
// clusters Java made from it on JDK 11, field by field and in Java's order
// (fixtures/psicquic-clusters/, from fixtures/ClusterProbe.java).
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { JavaHashMap } from '../java-compat/java-hashmap.ts';
import { type Cluster, clusterInteractions, firstShared, pairOf } from './psicquic-cluster.ts';
import { readMitab } from './psicquic-mitab.ts';

const MITAB = new URL('fixtures/interactors-java/mitab/', import.meta.url);
const CLUSTERS = new URL('fixtures/psicquic-clusters/', import.meta.url);

/** The database list each recorded resource's client clusters details on (§7). */
const DATABASES: Record<string, string> = {
  mint: 'uniprotkb,chebi,intact,mint',
  biogrid:
    'uniprotkb,chebi,intact,irefindex,ddbj/embl/genbank,refseq,entrez gene/locuslink,unknown',
};

const gunzip = (url: URL) => gunzipSync(readFileSync(url)).toString('utf8');

/**
 * A cluster written as ClusterProbe writes Java's: each map as Java's
 * toString lists it, in its iteration order. The probe's confidences leave
 * out the MI-score that scoring adds (T009).
 */
function written(c: Cluster): string {
  const map = (m: JavaHashMap<string, unknown>) =>
    `{${[...m.entries()].map(([k, v]) => `${k}=${Array.isArray(v) ? `[${v.join(', ')}]` : String(v)}`).join(', ')}}`;
  const pairs = [...c.pairs.entries()]
    .map(([key, pubmeds]) => {
      const { method, type } = pairOf(key);
      return `${String(method)}|${String(type)}=[${pubmeds.join(', ')}];`;
    })
    .join('');
  return [
    `${String(c.id)} id=${String(c.id)}`,
    `accsA=${map(c.accsA)}`,
    `accsB=${map(c.accsB)}`,
    `otherA=${map(c.otherA)}`,
    `otherB=${map(c.otherB)}`,
    `pubs=${c.publications.map((x) => `${x.database}:${x.identifier},`).join('')}`,
    `expDb=${map(c.experimentToDatabase)}`,
    `expPub=${map(c.experimentToPubmed)}`,
    `pairs={${pairs}}`,
    `distinct=[${[...c.distinctPublications.keys()].join(', ')}]`,
    `conf=${c.confidences.map((x) => `${x.type}:${x.value},`).join('')}`,
  ].join(' ');
}

const CASES = readdirSync(MITAB).flatMap((file) => {
  const name = file.replace('.tsv.gz', '');
  const resource = name.split('-')[0] ?? '';
  return [
    { name, mode: 'details', databases: DATABASES[resource] },
    { name, mode: 'summary', databases: undefined },
  ];
});

describe('clusterInteractions, as micluster 1.7.14 clusters for the Java service', () => {
  it.each(CASES)(
    'makes Java’s clusters of $name for $mode, field by field',
    ({ name, mode, databases }) => {
      const lines = readMitab(gunzip(new URL(`${name}.tsv.gz`, MITAB)));
      const java = gunzip(new URL(`${name}.${mode}.txt.gz`, CLUSTERS))
        .split('\n')
        .filter(Boolean);
      const ours = clusterInteractions(lines, databases).map(written);
      expect(ours).toHaveLength(java.length);
      const wrong = ours.flatMap((line, i) => (line === java[i] ? [] : [i + 1]));
      expect(wrong.slice(0, 10), `clusters that differ from Java's, by id`).toEqual([]);
    }
  );

  it('clusters summaries on uniprotkb and chebi, so their count can differ from the details’', () => {
    const lines = readMitab(gunzip(new URL('biogrid-P04637.tsv.gz', MITAB)));
    expect(clusterInteractions(lines, DATABASES['biogrid']).length).toBe(2580);
    expect(clusterInteractions(lines).length).toBe(2586);
  });

  it('keeps the experiments in the order of a table that started at 2, as Java’s does', () => {
    // A fresh HashMap would put 2620179 (bucket 5 of 16) first; Java's starts at 2 slots.
    const line = (experiment: string) =>
      [
        'entrez gene/locuslink:1781',
        'entrez gene/locuslink:1781',
        '-',
        '-',
        '-',
        '-',
        'psi-mi:"MI:0004"(affinity chromatography technology)',
        '-',
        `pubmed:${experiment}`,
        'taxid:9606',
        'taxid:9606',
        'psi-mi:"MI:0915"(physical association)',
        'psi-mi:"MI:0463"(biogrid)',
        `biogrid:${experiment}`,
        '-',
      ].join('\t');
    const [cluster] = clusterInteractions(
      readMitab(`${line('2620163')}\n${line('2620179')}\n`),
      DATABASES['biogrid']
    );
    expect([...(cluster?.experimentToDatabase.keys() ?? [])]).toEqual(['2620163', '2620179']);
  });

  it('takes the first other identifier in Java’s order when none is from the list', () => {
    // Asked of Java with this line (ClusterProbe, uniprotkb and chebi): it takes zeta
    // (bucket 0), not omega (first given) nor alpha (first sorted).
    const line = [
      'omega:O1|alpha:A1|zeta:Z1',
      'uniprotkb:P04637',
      '-',
      '-',
      '-',
      '-',
      'psi-mi:"MI:0018"(two hybrid)',
      '-',
      'pubmed:10000001',
      'taxid:9606',
      'taxid:9606',
      'psi-mi:"MI:0915"(physical association)',
      'psi-mi:"MI:0469"(IntAct)',
      'intact:EBI-1',
      '-',
    ].join('\t');
    const [cluster] = clusterInteractions(readMitab(`${line}\n`), 'uniprotkb,chebi');
    expect([...(cluster?.accsA.entries() ?? [])]).toEqual([['zeta', 'Z1']]);
    expect([...(cluster?.otherA.entries() ?? [])]).toEqual([
      ['alpha', ['A1']],
      ['omega', ['O1']],
    ]);
  });

  describe('in time that grows with the answer, not its square (the review of 17 Dec 2026)', () => {
    /** A BioGRID-like line between `a` and `b`, with these publications. */
    const line = (a: string, b: string, publications: string) =>
      [
        `uniprotkb:${a}`,
        `uniprotkb:${b}`,
        '-',
        '-',
        '-',
        '-',
        'psi-mi:"MI:0018"(two hybrid)',
        '-',
        publications,
        'taxid:9606',
        'taxid:9606',
        'psi-mi:"MI:0915"(physical association)',
        'psi-mi:"MI:0469"(IntAct)',
        `intact:EBI-${a}${b}`,
        'intact-miscore:0.5',
      ].join('\t');
    const timed = (text: string) => {
      const lines = readMitab(text);
      const started = performance.now();
      const clusters = clusterInteractions(lines, DATABASES['biogrid']);
      return { clusters, ms: performance.now() - started };
    };

    it('keeps each of a line’s 30,000 publications once, in order, without a scan for each', () => {
      const publications = Array.from({ length: 30_000 }, (_, i) => `pubmed:${String(i % 29_999)}`);
      const { clusters, ms } = timed(`${line('P04637', 'Q00001', publications.join('|'))}\n`);
      expect(clusters[0]?.publications.map((p) => p.identifier)).toEqual(
        publications.slice(0, 29_999).map((p) => p.slice('pubmed:'.length))
      );
      // Tens of ms; seconds when each was looked for in every one before it.
      // Room for a busy machine, as the cases below.
      expect(ms).toBeLessThan(4_000);
    });

    it('clusters 20,000 lines of one pair without a scan for each', () => {
      const pair = Array.from({ length: 20_000 }, (_, i) =>
        line('P04637', 'Q00001', `pubmed:${String(i)}`)
      );
      const { clusters, ms } = timed(`${pair.join('\n')}\n`);
      expect(clusters).toHaveLength(1);
      expect(clusters[0]?.distinctPublications.size).toBe(20_000);
      // 0.6 s; 17 s when each publication was looked for in every one before it.
      expect(ms).toBeLessThan(4_000);
    });

    it('clusters lines of 60,000 partners without a scan for each', () => {
      const partners = Array.from({ length: 60_000 }, (_, i) =>
        line('P04637', `Q${String(i).padStart(5, '0')}`, `pubmed:${String(i)}`)
      );
      const { clusters, ms } = timed(`${partners.join('\n')}\n`);
      expect(clusters).toHaveLength(60_000);
      // Each line's partner was looked for among all of P04637's clusters before.
      expect(ms).toBeLessThan(5_000);
    });

    it('clusters 20,000 lines of one key on both sides, sharing no accession, without a scan for each', () => {
      // P04637 and p04637 are one key (case aside) but not one accession: none of
      // these clusters' sides share one, so each line is a cluster of its own,
      // looked for among all of the key's before it.
      const lines = Array.from({ length: 20_000 }, (_, i) =>
        line('P04637', 'p04637', `pubmed:${String(i)}`).replace(
          'intact:EBI-P04637p04637',
          `intact:EBI-${String(i)}`
        )
      );
      const { clusters, ms } = timed(`${lines.join('\n')}\n`);
      expect(clusters.length).toBeGreaterThan(1);
      expect(ms).toBeLessThan(4_000);
    });
  });

  it('keeps two publications with one identifier in two databases, each once', () => {
    const line = [
      'uniprotkb:P04637',
      'uniprotkb:Q00001',
      '-',
      '-',
      '-',
      '-',
      'psi-mi:"MI:0018"(two hybrid)',
      '-',
      'pubmed:123|doi:123|pubmed:123',
      'taxid:9606',
      'taxid:9606',
      'psi-mi:"MI:0915"(physical association)',
      'psi-mi:"MI:0469"(IntAct)',
      'intact:EBI-1',
      '-',
    ].join('\t');
    const [cluster] = clusterInteractions(readMitab(`${line}\n`), DATABASES['biogrid']);
    expect(cluster?.publications.map((p) => `${p.database}:${p.identifier}`)).toEqual([
      'pubmed:123',
      'doi:123',
    ]);
  });

  it('finds the first cluster two keys share: the least, whichever list is the shorter', () => {
    expect(firstShared([1, 3, 5, 7, 9], [5, 9])).toBe(5);
    expect(firstShared([2, 4, 6], [1, 2, 3, 4, 5, 6])).toBe(2);
    expect(firstShared([4, 6, 8], [6, 7, 8, 9])).toBe(6);
    expect(firstShared([1, 2], [3, 4])).toBe(0);
    expect(firstShared([], [1])).toBe(0);
  });
});
