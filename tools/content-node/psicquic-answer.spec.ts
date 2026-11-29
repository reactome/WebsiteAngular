// @vitest-environment node
//
// The PSICQUIC answers, end to end from MITAB (spec 033 T011): T002 recorded
// the Java ContentService's answers for MINT and BioGRID with the MITAB each
// service had just served, and the whole port (T007-T011) rebuilds each of
// them byte for byte.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { JavaHashMap } from './java-hashmap.ts';
import {
  bodyAccessions,
  countOf,
  detailsJson,
  detailsOf,
  postOrder,
  summaryJson,
} from './psicquic-answer.ts';
import { clientFor } from './psicquic-clients.ts';
import { clusterInteractions } from './psicquic-cluster.ts';
import { readMitab } from './psicquic-mitab.ts';
import type { Ontology } from './psicquic-score.ts';

const RECORDED = new URL('fixtures/interactors-java/', import.meta.url);
const ONTOLOGY = (
  JSON.parse(readFileSync(new URL('fixtures/psicquic-ontology.json', import.meta.url), 'utf8')) as {
    branches: Ontology;
  }
).branches;

const mitab = (resource: string, acc: string) =>
  readMitab(
    gunzipSync(
      readFileSync(new URL(`mitab/${resource.toLowerCase()}-${acc}.tsv.gz`, RECORDED))
    ).toString('utf8')
  );
const details = (resource: string, acc: string) =>
  detailsOf(
    acc,
    resource,
    clusterInteractions(mitab(resource, acc), clientFor(resource).databases),
    ONTOLOGY
  );
// The summary clusters on micluster's default list, not the client's.
const count = (resource: string, acc: string) =>
  countOf(resource, clusterInteractions(mitab(resource, acc)), ONTOLOGY);
const hashOrder = (accs: string[]) => {
  const set = new JavaHashMap<string, true>();
  for (const acc of accs) set.set(acc, true);
  return [...set.keys()];
};
const java = (name: string) =>
  (JSON.parse(readFileSync(new URL(`${name}.json`, RECORDED), 'utf8')) as { body: string }).body;

describe('the PSICQUIC answers, rebuilt from the MITAB Java had', () => {
  const body = bodyAccessions('P04637,Q14204,Q13409');
  for (const resource of ['MINT', 'BioGrid']) {
    const r = resource.toLowerCase();
    it(`gives Java’s POST details for ${resource}, byte for byte`, () => {
      const entities = postOrder(body, () => true).map(
        (acc): [string, ReturnType<typeof details>] => [acc, details(resource, acc)]
      );
      expect(detailsJson(resource, entities)).toBe(java(`post-${r}-details`));
    });
    it(`gives Java’s POST summary for ${resource}`, () => {
      expect(
        summaryJson(
          resource,
          hashOrder(body).map((acc): [string, number] => [acc, count(resource, acc)])
        )
      ).toBe(java(`post-${r}-summary`));
    });
    it(`gives Java’s GET details and summary for ${resource}`, () => {
      expect(detailsJson(resource, [['Q14204', details(resource, 'Q14204')]])).toBe(
        java(`get-${r}-Q14204-details`)
      );
      expect(summaryJson(resource, [['Q14204', count(resource, 'Q14204')]])).toBe(
        java(`get-${r}-Q14204-summary`)
      );
    });
  }

  it('writes no entities when nothing passes the filter, as Java does', () => {
    expect(detailsJson('MINT', [['NOT_AN_ACCESSION', []]])).toBe(java('error-unknown-accession'));
  });
});

describe('what the answer is made from', () => {
  it('splits a body as the controller does: a leading empty kept, trailing ones dropped, each trimmed', () => {
    expect(bodyAccessions(' P04637 ;Q14204\tQ13409\n')).toEqual(['P04637', 'Q14204', 'Q13409']);
    expect(bodyAccessions(',P04637,,')).toEqual(['', 'P04637']);
  });

  it('trims the species off an alias, every "_HUMAN" and "HUMAN", and makes "_" a space', () => {
    const one = (alias: string) =>
      detailsJson('MINT', [
        ['P04637', [{ partner: { acc: 'Q00000', alias }, score: 0.5, evidences: [] }]],
      ]);
    expect(one('LT_SV40')).toContain('"alias":"LT SV40"');
    expect(one('P53_HUMAN')).toContain('"alias":"P53"');
    expect(one('HUMAN')).not.toContain('"alias"');
  });

  it('keeps the first of two interactions with one partner and one score, as Java’s TreeSet does', () => {
    // Two clusters whose partner is the query's own RefSeq id, tied at the top
    // score. Java's own path (fixtures/AnswerProbe.java) keeps the first: evidence 111.
    const tie = readMitab(
      readFileSync(new URL('fixtures/psicquic-answer-tie.tsv', import.meta.url), 'utf8')
    );
    const kept = detailsOf(
      'P04637',
      'BioGrid',
      clusterInteractions(tie, clientFor('BioGrid').databases),
      ONTOLOGY
    );
    expect(kept).toEqual([
      { partner: { acc: 'NP_000001', alias: null }, score: 0.623, evidences: ['111'] },
    ]);
  });
});
