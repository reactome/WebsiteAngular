// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { FLOOR } from '../../analysis-gateway/replay/compare.ts';
import { golden } from '../../analysis-gateway/replay/golden.ts';
import { hexDouble } from '../../analysis-gateway/replay/replay.ts';
import { dataFile, fixtureSource, random, type Model } from '../spec-support.ts';
import { SLOT, analyse, type AnalysisResult } from './analysis.ts';
import { readData, type AnalysisData } from './data.ts';
import { pValue } from './statistics.ts';

/**
 * One analysis (spec 040 T032): on the exporter's fixture, by hand; and on
 * seeded random data files, against a reference written here from
 * analysis-core's `EnrichmentAnalysis.analyse` and `PathwayNodeData` as plainly
 * as it reads, with sets of strings, so that the core's arrays and keys answer
 * for themselves.
 */

/** A result's values per pathway and slot, by pathway database id. */
function table(data: AnalysisData, result: AnalysisResult, values: ArrayLike<number>) {
  const { slots } = data;
  return Object.fromEntries(
    [...result.pathways].map((pathway, index) => [
      data.sections['pathways.dbId'][pathway] ?? 0,
      Array.from({ length: slots }, (_, slot) => values[index * slots + slot] ?? Number.NaN),
    ])
  );
}

describe('an analysis of the exporter’s fixture', () => {
  // The fixture (FlatTest): human R-HSA-1 and R-HSA-2 at the top, R-HSA-3 under
  // both; mouse R-MMU-10. P00001 (UniProt) is in R-HSA-3, the ChEBI 15377 (no
  // species) in R-HSA-1 and R-MMU-10, GENE1 an HGNC key of P00001, and the
  // mouse Q00005 projects to P00001. ChEBI's slot of R-HSA-1 and every slot of
  // R-MMU-10 have a ratio of 1.
  const data = readData(fixtureSource(), 99);
  // Slots: TOTAL, importable, then the main resources, UniProt first and ChEBI fourth.
  const [UNIPROT_SLOT, CHEBI_SLOT] = [2, 5];

  it('counts what it found per pathway, through every ancestor, with n per slot', () => {
    const result = analyse(data, { identifiers: ['P00001', '15377', 'NOPE', 'gene1'] });
    expect([...result.notFound]).toEqual([2]);
    // Two main identifiers (P00001 twice over, by its key and GENE1's), one not found.
    expect(result.sampleSize[SLOT.total]).toBe(3);
    expect(result.sampleSize[UNIPROT_SLOT]).toBe(2);
    expect(result.sampleSize[CHEBI_SLOT]).toBe(2);
    const found = table(data, result, result.entitiesFound);
    expect(Object.keys(found)).toEqual(['1', '2', '3', '10']);
    expect(found[1]?.slice(0, 6)).toEqual([2, 2, 1, 0, 0, 1]);
    expect(found[3]?.slice(0, 6)).toEqual([1, 1, 1, 0, 0, 0]);
    expect(found[10]?.slice(0, 6)).toEqual([1, 1, 0, 0, 0, 1]);
    // R-HSA-1's reactions: R-HSA-103 through P00001 in R-HSA-3, R-HSA-101 through 15377.
    expect(table(data, result, result.reactionsFound)[1]?.slice(0, 6)).toEqual([2, 2, 1, 0, 0, 1]);
  });

  it('gives Java’s p-values, a ratio of 1 a p-value of 0, and FDRs per species’ hierarchy', () => {
    const result = analyse(data, { identifiers: ['P00001', '15377', 'NOPE', 'gene1'] });
    const p = table(data, result, result.pValue);
    // R-HSA-1, TOTAL: P(X >= 2), n 3, ratio 0.75.
    expect(p[1]?.[SLOT.total]).toBe(3 * 0.75 ** 2 * 0.25 + 0.75 ** 3);
    expect(p[1]?.[CHEBI_SLOT]).toBe(0);
    expect(p[10]?.[SLOT.total]).toBe(0);
    expect(Number.isNaN(p[1]?.[3])).toBe(true);
    const fdr = table(data, result, result.fdr);
    // Human's TOTAL list: 0.578125, 0.84375, 0.875; mouse's apart.
    expect([1, 2, 3].map((id) => fdr[id]?.[SLOT.total])).toEqual([0.875, 0.875, 0.875]);
    expect(fdr[10]?.[SLOT.total]).toBe(0);
  });

  it('projects to the species asked for, and keeps what it found and its reactions per pathway', () => {
    const result = analyse(data, { identifiers: ['Q00005', 'NOPE'], species: 0 });
    expect([...result.notFound]).toEqual([1]);
    expect([...result.pathways].map((p) => data.sections['pathways.dbId'][p])).toEqual([1, 2, 3]);
    expect([...result.sampleId].map((id) => data.string(id))).toEqual(['P00001']);
    // R-HSA-3's: Q00005, by its UniProt key, as P00001; its reaction R-HSA-103 under UniProt.
    const at = 2;
    const triples = result.found.subarray(result.foundOffsets[at], result.foundOffsets[at + 1]);
    expect([...triples]).toEqual([0, 0, 0]);
    const pairs = result.reactions.subarray(
      result.reactionOffsets[at],
      result.reactionOffsets[at + 1]
    );
    expect([...pairs].map((v, i) => (i % 2 ? data.sections['reactions.dbId'][v] : v))).toEqual([
      0, 103,
    ]);
    expect(analyse(data, { identifiers: ['Q00005'], species: 1 }).pathways.length).toBe(1);
    expect(() => analyse(data, { identifiers: [], species: 2 })).toThrow(RangeError);
  });

  it('finds nothing in nothing', () => {
    const result = analyse(data, { identifiers: [] });
    expect(result.pathways.length).toBe(0);
    expect([...result.sampleSize]).toEqual(new Array<number>(data.slots).fill(0));
  });
});

const RESOURCES = [
  ['UNIPROT', 1],
  ['ENSEMBL', 1],
  ['CHEBI', 1],
  ['NCBI_PROTEIN', 2],
  ['HGNC', 0],
] as const;
const [UNIPROT, ENSEMBL, CHEBI, NCBI_PROTEIN, HGNC] = [0, 1, 2, 3, 4] as const;
const MAIN = 4;

/**
 * A random data file of two species: hierarchies with pathways on several
 * routes, entities sharing main identifiers (across rows, and across
 * resources), small molecules in both species, orthologues, an auxiliary
 * resource, isoform keys and gene names of several entities, some ratios of 1.
 */
function randomModel(seed: number): Model {
  const next = random(seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
  const pathways = 40;
  const species = (p: number) => (p < 28 ? 0 : 1);
  const closure: number[][] = [];
  for (let p = 0; p < pathways; p += 1) {
    const parents = Array.from({ length: p }, (_, q) => q).filter(
      (q) => species(q) === species(p) && next() < 0.12
    );
    closure.push(
      [...new Set(parents.flatMap((q) => [q, ...(closure[q] ?? [])]))].sort((a, b) => a - b)
    );
  }
  const ratio = () => (next() < 0.05 ? 1 : Math.max(1e-4, next() * 0.6));
  const pathwayModels = closure.map((ancestors, p) => ({
    species: species(p),
    ancestors,
    counters: Object.fromEntries(
      Array.from({ length: 2 + MAIN }, (_, slot) => [slot, [ratio(), ratio(), ratio()] as const])
    ),
  }));
  const ids = Array.from({ length: 24 }, (_, i) => `P${String(i).padStart(5, '0')}`);
  const entities: Model['entities'][number][] = [];
  for (let e = 0; e < 90; e += 1) {
    const own = next() < 0.15 ? -1 : next() < 0.7 ? 0 : 1;
    const resource = own === -1 ? CHEBI : pick([UNIPROT, UNIPROT, ENSEMBL, NCBI_PROTEIN]);
    const mainId = own === -1 ? String(15000 + Math.floor(next() * 6)) : pick(ids);
    const mine = Array.from({ length: pathways }, (_, p) => p).filter(
      (p) => own === -1 || species(p) === own
    );
    entities.push({
      species: own,
      resource,
      mainId,
      pathways: Array.from({ length: 1 + Math.floor(next() * 3) }, () => [
        pick(mine),
        Array.from({ length: Math.floor(next() * 3) }, () => Math.floor(next() * 30)),
      ]),
    });
  }
  entities.forEach((entity, e) => {
    if (entity.species === -1 || next() < 0.5) return;
    const other = entities.findIndex((o, i) => i > e && o.species === 1 - entity.species);
    if (other >= 0) Object.assign(entity, { projection: [[1 - entity.species, other]] });
  });
  const keys: Record<string, [number, number][]> = {};
  const add = (key: string, resource: number, entity: number) => {
    const list = (keys[key] ??= []);
    if (!list.some(([r, x]) => r === resource && x === entity)) list.push([resource, entity]);
  };
  // Isoforms, each an entity of its own: of an accession that is a key, and of
  // Q accessions known only through their isoforms.
  const isoform = (base: string, of: Model['entities'][number]) =>
    entities.push({ ...of, mainId: `${base}-${1 + Math.floor(next() * 3)}` });
  for (const entity of [...entities])
    if (entity.resource === UNIPROT && next() < 0.3) isoform(entity.mainId, entity);
  for (const entity of [...entities])
    if (entity.resource === UNIPROT && next() < 0.2)
      isoform(entity.mainId.replace('P', 'Q'), entity);
  entities.forEach((entity, e) => {
    add(entity.mainId, entity.resource, e);
    if (next() < 0.3) add(`GENE${Math.floor(next() * 8)}`, HGNC, e);
    // One key, one entity, two resources: found once per key resource.
    if (next() < 0.2) add(entity.mainId, HGNC, e);
  });
  return {
    resources: RESOURCES,
    species: [48887, 10090],
    pathways: Array.from({ length: pathways }, (_, p) => 1000 + p),
    pathwayModels,
    reactions: Array.from({ length: 30 }, (_, r) => 5000 + r),
    entities,
    keys,
    interactorKeys: {},
    interactors: [],
  };
}

/** The UniProt accession `expandIdentifierWithPolimorfism` widens to its isoforms. */
const UNIPROT_PATTERN =
  /^(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})$/;

/** Per pathway database id: per slot, a value. */
type Table = Record<number, number[]>;

/**
 * The analysis as analysis-core's Java reads, over the model, with sets: what
 * analyse must give. p-values through the same `pValue` (statistics.spec.ts
 * holds it to golden); FDRs by R's p.adjust in doubles.
 */
function reference(model: Model, identifiers: string[], projectTo?: number) {
  const slots = 2 + MAIN;
  const isAux = (r: number) => RESOURCES[r]?.[1] === 2;
  const notFound: number[] = [];
  const sample = new Set<string>();
  const sampleResources = new Map<string, number>();
  interface Hits {
    ids: Set<string>[];
    reactions: Set<number>[];
  }
  const hits = new Map<number, Hits>();
  const found = new Set<string>();
  const reactionPairs = new Set<string>();
  const hitsOf = (p: number): Hits => {
    const known = hits.get(p);
    if (known) return known;
    const made: Hits = {
      ids: Array.from({ length: slots }, () => new Set<string>()),
      reactions: Array.from({ length: slots }, () => new Set<number>()),
    };
    hits.set(p, made);
    return made;
  };
  identifiers.forEach((identifier, index) => {
    const id = identifier.toUpperCase();
    const keyNames = Object.keys(model.keys).filter(
      (key) => key === id || (UNIPROT_PATTERN.test(id) && key.startsWith(`${id}-`))
    );
    let wasFound = false;
    for (const [keyResource, entity] of keyNames.flatMap((key) => model.keys[key] ?? [])) {
      const own = model.entities[entity];
      const node =
        projectTo === undefined || own?.species === -1 || own?.species === projectTo
          ? entity
          : own?.projection?.find(([s]) => s === projectTo)?.[1];
      const e = node === undefined ? undefined : model.entities[node];
      if (e === undefined) continue;
      wasFound = true;
      const main = `${e.resource}:${e.mainId}`;
      sample.add(main);
      sampleResources.set(main, e.resource);
      for (const [leaf, reactions] of e.pathways ?? [])
        for (const p of [leaf, ...(model.pathwayModels?.[leaf]?.ancestors ?? [])]) {
          const h = hitsOf(p);
          found.add(`${p}|${index}|${keyResource}|${main}`);
          for (const slot of [SLOT.total, isAux(e.resource) ? -1 : SLOT.importable, 2 + e.resource])
            if (slot >= 0) {
              h.ids[slot]?.add(slot < 2 ? e.mainId : main);
              for (const r of reactions) {
                h.reactions[slot]?.add(r);
                if (slot >= 2) reactionPairs.add(`${p}|${e.resource}|${r}`);
              }
            }
        }
    }
    if (!wasFound) notFound.push(index);
  });
  const n = new Array<number>(slots).fill(notFound.length);
  for (const resource of sampleResources.values()) {
    n[SLOT.total] = (n[SLOT.total] ?? 0) + 1;
    if (!isAux(resource)) n[SLOT.importable] = (n[SLOT.importable] ?? 0) + 1;
    n[2 + resource] = (n[2 + resource] ?? 0) + 1;
  }
  const dbId = (p: number) => model.pathways[p] ?? 0;
  const entitiesFound: Table = {};
  const reactionsFound: Table = {};
  const pValues: Table = {};
  for (const [p, h] of hits) {
    entitiesFound[dbId(p)] = h.ids.map((s) => s.size);
    reactionsFound[dbId(p)] = h.reactions.map((s) => s.size);
    pValues[dbId(p)] = h.ids.map((s, slot) =>
      s.size === 0
        ? Number.NaN
        : pValue(model.pathwayModels?.[p]?.counters?.[slot]?.[0] ?? 0, n[slot] ?? 0, s.size)
    );
  }
  const fdr: Table = Object.fromEntries(
    [...hits.keys()].map((p) => [dbId(p), new Array<number>(slots).fill(Number.NaN)])
  );
  for (const own of [0, 1])
    for (let slot = 0; slot < slots; slot += 1) {
      const list = [...hits.keys()]
        .filter((p) => model.pathwayModels?.[p]?.species === own)
        .map((p) => ({ id: dbId(p), p: pValues[dbId(p)]?.[slot] ?? Number.NaN }))
        .filter(({ p }) => !Number.isNaN(p))
        .sort((a, b) => a.p - b.p);
      let running = 1;
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const entry = list[i];
        if (!entry) continue;
        running = Math.min(running, (entry.p * list.length) / (i + 1));
        const row = fdr[entry.id];
        if (row) row[slot] = running;
      }
    }
  return { notFound, n, entitiesFound, reactionsFound, pValues, fdr, found, reactionPairs };
}

describe('an analysis of random data files', () => {
  // Seen failing, each from a kept copy: the TOTALs counted by resource and
  // identifier (not by identifier alone); the auxiliary resource kept in the
  // importable TOTAL, for entities and for reactions; ancestors not hit; the
  // importable n counting the auxiliary resource; one BH list over every
  // species; isoforms not taken; the reactions ratio read for the entities';
  // what was found kept once per identifier, whatever its key's resource; the
  // TOTAL's reactions counted per resource; the visits taken in identifier
  // order, so the stamps' runs break.
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('is the reference’s, seed %i', (seed) => {
    const model = randomModel(seed);
    const data = dataFile(model);
    const next = random(seed * 977);
    // The keys, and the accessions whose isoforms alone are keys.
    const keyNames = [
      ...Object.keys(model.keys),
      ...Object.keys(model.keys)
        .filter((key) => key.startsWith('Q'))
        .map((key) => key.replace(/-\d$/, '')),
    ];
    for (let run = 0; run < 12; run += 1) {
      const identifiers = [
        ...new Set(
          Array.from({ length: 1 + Math.floor(next() * 25) }, () => {
            const key = keyNames[Math.floor(next() * keyNames.length)] ?? '';
            const roll = next();
            return roll < 0.1 ? `UNKNOWN${run}` : roll < 0.3 ? key.toLowerCase() : key;
          })
        ),
      ];
      const projectTo = run % 3 === 0 ? undefined : run % 3 === 1 ? 0 : 1;
      const expected = reference(model, identifiers, projectTo);
      const result = analyse(data, { identifiers, species: projectTo });
      const where = `run ${run}: ${identifiers.join(' ')} to ${String(projectTo)}`;
      expect([...result.notFound], where).toEqual(expected.notFound);
      expect([...result.sampleSize], where).toEqual(expected.n);
      expect(table(data, result, result.entitiesFound), where).toEqual(expected.entitiesFound);
      expect(table(data, result, result.reactionsFound), where).toEqual(expected.reactionsFound);
      expect(table(data, result, result.pValue), where).toEqual(expected.pValues);
      const fdr = table(data, result, result.fdr);
      for (const [id, row] of Object.entries(expected.fdr))
        row.forEach((value, slot) => {
          const mine = fdr[Number(id)]?.[slot] ?? 0;
          if (Number.isNaN(value)) expect(mine, where).toBeNaN();
          else
            expect(Math.abs(mine - value), `${where}: ${id} slot ${slot}`).toBeLessThanOrEqual(
              value * 1e-14
            );
        });
      const main = (sample: number) =>
        `${result.sampleResource[sample]}:${data.string(result.sampleId[sample] ?? 0)}`;
      const found = new Set<string>();
      const pairs = new Set<string>();
      result.pathways.forEach((pathway, at) => {
        const triples = result.found.subarray(result.foundOffsets[at], result.foundOffsets[at + 1]);
        for (let i = 0; i < triples.length; i += 3)
          found.add(`${pathway}|${triples[i]}|${triples[i + 1]}|${main(triples[i + 2] ?? 0)}`);
        const two = result.reactions.subarray(
          result.reactionOffsets[at],
          result.reactionOffsets[at + 1]
        );
        for (let i = 0; i < two.length; i += 2) pairs.add(`${pathway}|${two[i]}|${two[i + 1]}`);
      });
      expect([...found].sort(), where).toEqual([...expected.found].sort());
      expect([...pairs].sort(), where).toEqual([...expected.reactionPairs].sort());
      expect(result.found.length / 3, where).toBe(expected.found.size);
    }
  });
});

describe('an analysis against golden', () => {
  // golden.ts (the replay's reference, 80-digit arithmetic) and the core each
  // keep Java's rules (a ratio of 1 is 0, BH per species' hierarchy, each
  // pathway once) in code of their own. Here the core's n, p and k go through
  // golden as the dump's rows would, each pathway under a stable id of its
  // hierarchy's species, and golden's p-values and FDRs must be the core's.
  // Seen failing: the core's BH lists over every species; golden's lists
  // keyed by case and resource alone; golden's ratio of 1 given the tail.
  const RESOURCE_NAMES = ['TOTAL', 'TOTAL-importable', ...RESOURCES.slice(0, MAIN).map(([n]) => n)];
  const CODES = ['HSA', 'MMU'];
  const relative = (a: number, b: number) => {
    const m = Math.max(Math.abs(a), Math.abs(b));
    return m < FLOOR ? 0 : Math.abs(a - b) / m;
  };

  it.each([1, 2, 3, 4])('gives golden’s p-values and FDRs, seed %i', (seed) => {
    const model = randomModel(seed);
    const data = dataFile(model);
    const { slots } = data;
    const next = random(seed * 131);
    const keyNames = Object.keys(model.keys);
    // Runs whose lists of two or more pathways lie in both hierarchies.
    let bothHierarchies = 0;
    for (let run = 0; run < 6; run += 1) {
      const identifiers = [
        ...new Set(
          Array.from(
            { length: 1 + Math.floor(next() * 25) },
            () => keyNames[Math.floor(next() * keyNames.length)] ?? ''
          )
        ),
      ];
      const result = analyse(data, { identifiers, species: run % 2 ? undefined : 0 });
      const rows: Parameters<typeof golden>[0] = [];
      const mine: [p: number, fdr: number][] = [];
      result.pathways.forEach((pathway, index) => {
        const own = data.sections['pathways.species'][pathway] ?? 0;
        const dbId = data.sections['pathways.dbId'][pathway] ?? 0;
        for (let slot = 0; slot < slots; slot += 1) {
          const at = index * slots + slot;
          if (Number.isNaN(result.pValue[at])) continue;
          const ratio = model.pathwayModels?.[pathway]?.counters?.[slot]?.[0] ?? 0;
          rows.push({
            case: `run ${run}`,
            stId: `R-${CODES[own]}-${dbId}`,
            resource: RESOURCE_NAMES[slot] ?? '',
            n: result.sampleSize[slot] ?? 0,
            pHex: hexDouble(ratio),
            k: result.entitiesFound[at] ?? 0,
          });
          mine.push([result.pValue[at] ?? Number.NaN, result.fdr[at] ?? Number.NaN]);
        }
      });
      const sizes = new Map<string, number>();
      for (const r of rows) {
        const key = `${r.resource} ${r.stId.slice(2, 5)}`;
        sizes.set(key, (sizes.get(key) ?? 0) + 1);
      }
      const codes = new Set(
        [...sizes].filter(([, size]) => size >= 2).map(([key]) => key.split(' ')[1])
      );
      if (codes.size === 2) bothHierarchies += 1;
      golden(rows).forEach((row, i) => {
        const [p, fdr] = mine[i] ?? [];
        const where = `run ${run}: ${row.stId} ${row.resource}`;
        expect(relative(p ?? Number.NaN, Number(row.pValue)), where).toBeLessThanOrEqual(1e-10);
        expect(relative(fdr ?? Number.NaN, Number(row.fdr)), where).toBeLessThanOrEqual(1e-10);
      });
    }
    // Half the runs or more had lists of two or more pathways in both species'
    // hierarchies, so pooling them would change an FDR. Seen failing: the data
    // files built with one species only.
    expect(bothHierarchies).toBeGreaterThanOrEqual(3);
  });
});
