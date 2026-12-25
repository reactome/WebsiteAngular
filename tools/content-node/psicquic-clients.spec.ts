// @vitest-environment node
//
// interactor-core 1.1.5's per-resource clients, as the Java ContentService
// applies them (spec 033 T010, research-psicquic.md §7). The whole chain,
// MITAB to client, against Java's own answers (fixtures/ClientProbe.java on
// the deployed jars, JDK 11):
// - the MITAB T002 recorded from MINT and BioGRID;
// - one or two accessions' MITAB from each other active service (ChEMBL,
//   HPIDb, InnateDB, InnateDB-All, Reactome-FIs, IntAct and UniProt for the
//   generic client), taken on 28 Nov 2026, authors replaced;
// - a made-up MITAB for the clients whose services are inactive (BIND,
//   Mentha, MatrixDB, GeneMANIA, ZINC) and for an unlisted name (DIP).
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { jdk11DoubleText } from '../java-compat/java-double.ts';
import { jdk11FloatText } from './java-float.ts';
import { clientFor, clientInteraction, withScore } from './psicquic-clients.ts';
import { clusterInteractions, pairOf } from './psicquic-cluster.ts';
import { readMitab } from './psicquic-mitab.ts';
import { miScore, type Ontology } from './psicquic-score.ts';

const CLIENTS = new URL('fixtures/psicquic-clients/', import.meta.url);
const RECORDED = new URL('fixtures/interactors-java/mitab/', import.meta.url);
const ONTOLOGY = (
  JSON.parse(readFileSync(new URL('fixtures/psicquic-ontology.json', import.meta.url), 'utf8')) as {
    branches: Ontology;
  }
).branches;

const text = (url: URL) => readFileSync(url, 'utf8');
const gunzip = (url: URL) => gunzipSync(readFileSync(url)).toString('utf8');

/** Each cluster's client interaction, written as ClientProbe writes Java's. */
function written(resource: string, mitab: string): string[] {
  const client = clientFor(resource);
  return clusterInteractions(readMitab(mitab), client.databases).map((c) => {
    const pairs = [...c.pairs.entries()].map(([key, pubs]) => ({
      ...pairOf(key),
      publications: pubs.length,
    }));
    const score = jdk11FloatText(miScore(pairs, c.distinctPublications.size, ONTOLOGY));
    const it = clientInteraction(client, c, score);
    if (it === null) return `${String(c.id)} null`;
    const side = (x: { acc: string; alias: string | null }) => `${x.acc}|${String(x.alias)}`;
    return `${String(c.id)} A=${side(it.a)} B=${side(it.b)} score=${jdk11DoubleText(it.score)} ev=${it.evidences.map((e) => `${e},`).join('')}`;
  });
}

const java = (url: URL) => text(url).split('\n').filter(Boolean);
const differing = (ours: string[], theirs: string[]) =>
  ours.flatMap((line, i) =>
    line === theirs[i] ? [] : [`${String(i + 1)}: ${line} | Java ${String(theirs[i])}`]
  );

describe('the clients, as interactor-core 1.1.5 applies them for the Java service', () => {
  it.each(readdirSync(RECORDED).map((f) => f.replace('.tsv.gz', '')))(
    'gives Java’s interactions for T002’s recorded %s',
    (name) => {
      const resource = name.startsWith('mint') ? 'MINT' : 'BioGrid';
      const theirs = java(new URL(`recorded-${name}.txt`, CLIENTS));
      const ours = written(resource, gunzip(new URL(`${name}.tsv.gz`, RECORDED)));
      expect(ours).toHaveLength(theirs.length);
      expect(differing(ours, theirs).slice(0, 5)).toEqual([]);
    }
  );

  it.each(readdirSync(new URL('mitab/', CLIENTS)).map((f) => f.replace('.tsv.gz', '')))(
    'gives Java’s interactions for %s',
    (name) => {
      const resource = name.slice(0, name.lastIndexOf('-'));
      const theirs = java(new URL(`${name}.txt`, CLIENTS));
      const ours = written(resource, gunzip(new URL(`mitab/${name}.tsv.gz`, CLIENTS)));
      expect(ours).toHaveLength(theirs.length);
      expect(differing(ours, theirs).slice(0, 5)).toEqual([]);
    }
  );

  it.each(['BIND', 'mentha', 'MatrixDB', 'GeneMANIA', 'ZINC', 'DIP'])(
    'gives Java’s interactions with the %s client for the made-up MITAB',
    (resource) => {
      const theirs = java(new URL(`synthetic-${resource}.txt`, CLIENTS));
      expect(differing(written(resource, text(new URL('synthetic.tsv', CLIENTS))), theirs)).toEqual(
        []
      );
    }
  );
});

describe('withScore, the score put where the clients read it', () => {
  it('replaces the first miscore, in any case, and otherwise adds one', () => {
    const before = [
      { type: 'author score', value: 'high', text: null },
      { type: 'MIscore', value: '0.1', text: null },
    ];
    expect(withScore(before, '0.4')[1]).toEqual({ type: 'MIscore', value: '0.4', text: null });
    expect(withScore(before.slice(0, 1), '0.4')).toEqual([
      ...before.slice(0, 1),
      { type: 'miscore', value: '0.4', text: null },
    ]);
  });
});
