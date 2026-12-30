/**
 * One overrepresentation analysis (spec 040 T032): the submitted identifiers
 * found in the data file, the pathways they hit, and each pathway's counts,
 * p-values and FDRs, as analysis-core's `EnrichmentAnalysis.analyse` and
 * `HierarchiesData.setResultStatistics` compute them with the fixes of
 * research R4 (the fixed Java's steps), over arrays of this analysis's own:
 * the data file is only read, so analyses at once share it.
 *
 * - **Found.** Each identifier is looked up as `IdentifiersMap.get(identifier)`
 *   does, its UniProt isoforms added (`isoformKeys`, mapping.ts), each entity
 *   projected to the species asked for (`EntityNode.getProjection`), if any.
 *   An identifier none of whose entities is left is not found. Each entity
 *   left is a main identifier of the sample (`newSample`: equal by resource
 *   and identifier), and hits each pathway it is in and every ancestor of
 *   that pathway on any route (`PathwayNode.process`), with the reactions it
 *   has in the pathway it is in.
 * - **Counts**, per pathway and counter slot (TOTAL, the importable-only
 *   TOTAL, each main resource): the main identifiers found, distinct by
 *   identifier alone in the two TOTALs and by resource and identifier per
 *   resource (`getFoundEntities`, `AnalysisIdentifier.equals`), and the
 *   reactions found, distinct by reaction (`AnalysisReaction.equals`). The
 *   importable TOTALs leave out the auxiliary main resources.
 * - **The sample size** n per slot: the sample's main identifiers in the
 *   slot's resources, plus every identifier not found.
 * - **p-values** (statistics.ts) where a slot found anything: k the found
 *   count (fix (c): the count the aggregating counters computed, which with
 *   interactors, T036, counts them too), p the slot's entities ratio, read
 *   from the data file.
 * - **FDRs** (statistics.ts) per species' hierarchy, as Java loops over them,
 *   in three kinds of list, each pathway once (fix (b)): each main resource's
 *   pathways with a p-value there, every pathway hit (TOTAL), and those with
 *   a p-value in an importable resource (the importable TOTAL).
 *
 * Interactors (T036) and expression values (T037) are not here yet.
 *
 * Browser-safe (FR-029): no Node API.
 */
import { PRESENT, RATIOS, type AnalysisData } from './data.ts';
import { isoformKeys, project } from './mapping.ts';
import { benjaminiHochberg, pValue } from './statistics.ts';

/** What one analysis is asked. */
export interface AnalysisRequest {
  /** The submitted identifiers, each once, in the order given (the parser's). */
  readonly identifiers: readonly string[];
  /** The species (a row of `species`) to project to, or none: no projection. */
  readonly species?: number | undefined;
}

/**
 * What one analysis found, in typed arrays (passed between threads without a
 * copy). A slot is a pathway's counter slot: `TOTAL`, `IMPORTABLE`, then main
 * resource r at `2 + r` (data.ts). Per pathway and slot, an array holds
 * `pathways.length * slots` values, the pathway's at `index * slots + slot`.
 */
export interface AnalysisResult {
  /** The submitted identifiers not found, as indices into the request's, in its order. */
  readonly notFound: Uint32Array;
  /** The sample's main identifiers: each one's main resource and identifier (a string index). */
  readonly sampleResource: Uint32Array;
  readonly sampleId: Uint32Array;
  /** The sample size n per slot, the identifiers not found included. */
  readonly sampleSize: Uint32Array;
  /** The pathways hit, as rows of `pathways`, ascending. */
  readonly pathways: Uint32Array;
  /** Per pathway and slot: main identifiers found, and reactions found. */
  readonly entitiesFound: Uint32Array;
  readonly reactionsFound: Uint32Array;
  /** Per pathway and slot: the p-value and the FDR, NaN where Java has none (null). */
  readonly pValue: Float64Array;
  readonly fdr: Float64Array;
  /**
   * Per pathway, what was found in it: triples of the submitted identifier
   * (its index), the resource of the key it was found by, and the sample's
   * main identifier (its index), each once (`PathwayNodeData.entities`).
   * The pathway's are those from `foundOffsets[index]` to the next, in triples.
   */
  readonly foundOffsets: Uint32Array;
  readonly found: Uint32Array;
  /** Per pathway, its reactions found: pairs of main resource and reaction (a row of `reactions`). */
  readonly reactionOffsets: Uint32Array;
  readonly reactions: Uint32Array;
}

/** The counter slots every pathway has before its main resources'. */
export const SLOT = { total: 0, importable: 1 } as const;
/** `resources.kind` of an auxiliary main resource, which the importable TOTAL leaves out. */
const AUX_KIND = 2;
/** Where a slot's entities ratio lies among its ratios. */
const ENTITIES_RATIO = RATIOS.indexOf('entities');

/** A list section's row: the values between its offsets. */
const row = (offsets: Uint32Array, values: Uint32Array, index: number) =>
  values.subarray(offsets[index] ?? 0, offsets[index + 1] ?? 0);

/** Adds to a count in place. */
const add = (counts: Uint32Array, index: number, by = 1) => {
  counts[index] = (counts[index] ?? 0) + by;
};

/** Per-group lists in typed arrays: the groups' offsets, then the values in group order. */
function grouped(groups: number, width: number, records: number[]) {
  const offsets = new Uint32Array(groups + 1);
  for (let i = 0; i < records.length; i += width + 1) add(offsets, (records[i] ?? 0) + 1, width);
  for (let g = 0; g < groups; g += 1) offsets[g + 1] = (offsets[g + 1] ?? 0) + (offsets[g] ?? 0);
  const values = new Uint32Array(offsets[groups] ?? 0);
  const next = offsets.slice(0, groups);
  for (let i = 0; i < records.length; i += width + 1) {
    const group = records[i] ?? 0;
    for (let j = 1; j <= width; j += 1) values[(next[group] ?? 0) + j - 1] = records[i + j] ?? 0;
    next[group] = (next[group] ?? 0) + width;
  }
  return { offsets, values };
}

/** One analysis of `request` over `data`. */
export function analyse(data: AnalysisData, request: AnalysisRequest): AnalysisResult {
  const s = data.sections;
  const { slots, mainResources } = data;
  const { species } = request;
  if (
    species !== undefined &&
    !(Number.isInteger(species) && species >= 0 && species < s['species.dbId'].length)
  )
    throw new RangeError(`no species row ${species} in the data file`);
  const entities = s['entities.species'].length;
  const reactionRows = s['reactions.dbId'].length;
  const isAux = (resource: number) => s['resources.kind'][resource] === AUX_KIND;

  // 1. What each identifier reaches: a visit per entity left after projection,
  // as (identifier, key resource, entity, sample), and the sample's main
  // identifiers, each once by resource and identifier (newSample).
  const sampleIndex = new Map<number, number>();
  const sampleResource: number[] = [];
  const sampleId: number[] = [];
  const notFound: number[] = [];
  const visits: number[] = [];
  request.identifiers.forEach((identifier, index) => {
    // IdentifiersMap.get: a MapSet<Resource, EntityNode>, each pair once.
    const pairs = new Set<number>();
    for (const key of isoformKeys(data, identifier)) {
      const values = row(s['identifiers.entities.offsets'], s['identifiers.entities.values'], key);
      for (let i = 0; i + 1 < values.length; i += 2)
        pairs.add((values[i] ?? 0) * entities + (values[i + 1] ?? 0));
    }
    let found = false;
    for (const pair of pairs) {
      const entity = pair % entities;
      const node = species === undefined ? entity : project(data, entity, species);
      if (node === undefined) continue;
      found = true;
      const resource = s['entities.resource'][node] ?? 0;
      const id = s['entities.mainId'][node] ?? 0;
      const sampleKey = id * mainResources + resource;
      let sample = sampleIndex.get(sampleKey);
      if (sample === undefined) {
        sample = sampleResource.push(resource) - 1;
        sampleId.push(id);
        sampleIndex.set(sampleKey, sample);
      }
      visits.push(index, (pair - entity) / entities, node, sample);
    }
    if (!found) notFound.push(index);
  });

  // 2. The pathways each visit hits: the entity's own, and every ancestor of
  // each (PathwayNode.process). The visits are taken by main identifier, then
  // sample, identifier and key resource, so that what is counted once per
  // pathway comes in runs, each told apart by a stamp per pathway: the last
  // sample, main identifier and (identifier, key resource, sample) that hit it.
  const field = (visit: number, at: number) => visits[visit * 4 + at] ?? 0;
  const idOf = (visit: number) => sampleId[field(visit, 3)] ?? 0;
  const order = Array.from({ length: visits.length / 4 }, (_, visit) => visit).sort(
    (a, b) =>
      idOf(a) - idOf(b) ||
      field(a, 3) - field(b, 3) ||
      field(a, 0) - field(b, 0) ||
      field(a, 1) - field(b, 1)
  );
  const pathwayCount = s['pathways.dbId'].length;
  const counts = new Uint32Array(pathwayCount * slots);
  const stamp = () => new Int32Array(pathwayCount).fill(-1);
  const [bySample, byId, byIdImportable, byVisit] = [stamp(), stamp(), stamp(), stamp()];
  const foundRecords: number[] = [];
  const reactionKeys: number[] = [];
  let run = -1;
  order.forEach((visit, i) => {
    const index = field(visit, 0);
    const keyResource = field(visit, 1);
    const node = field(visit, 2);
    const sample = field(visit, 3);
    const before = order[i - 1];
    if (before === undefined || [0, 1, 3].some((at) => field(before, at) !== field(visit, at)))
      run += 1;
    const resource = sampleResource[sample] ?? 0;
    const id = sampleId[sample] ?? 0;
    const importable = !isAux(resource);
    const from = s['entities.pathways.offsets'][node] ?? 0;
    const to = s['entities.pathways.offsets'][node + 1] ?? 0;
    for (let at = from; at < to; at += 1) {
      const leaf = s['entities.pathways.values'][at] ?? 0;
      const reactions = row(s['entities.reactions.offsets'], s['entities.reactions.values'], at);
      const ancestors = row(s['pathways.ancestors.offsets'], s['pathways.ancestors.values'], leaf);
      for (let a = -1; a < ancestors.length; a += 1) {
        const pathway = a < 0 ? leaf : (ancestors[a] ?? 0);
        // Per resource by resource and identifier (a sample); in the TOTALs by identifier alone.
        if (bySample[pathway] !== sample) {
          bySample[pathway] = sample;
          add(counts, pathway * slots + 2 + resource);
          if (byId[pathway] !== id) {
            byId[pathway] = id;
            add(counts, pathway * slots + SLOT.total);
          }
          if (importable && byIdImportable[pathway] !== id) {
            byIdImportable[pathway] = id;
            add(counts, pathway * slots + SLOT.importable);
          }
        }
        if (byVisit[pathway] !== run) {
          byVisit[pathway] = run;
          foundRecords.push(pathway, index, keyResource, sample);
        }
        for (const reaction of reactions)
          reactionKeys.push((pathway * mainResources + resource) * reactionRows + reaction);
      }
    }
  });

  // The pathways hit, and each one's place in the result.
  const place = new Int32Array(pathwayCount).fill(-1);
  const hitRows: number[] = [];
  bySample.forEach((sample, pathway) => {
    if (sample >= 0) place[pathway] = hitRows.push(pathway) - 1;
  });
  const pathways = Uint32Array.from(hitRows);
  const entitiesFound = new Uint32Array(pathways.length * slots);
  pathways.forEach((pathway, index) =>
    entitiesFound.set(counts.subarray(pathway * slots, (pathway + 1) * slots), index * slots)
  );

  // 3. Reactions found, each (pathway, resource, reaction) once, in order:
  // per resource, and in the TOTALs by reaction alone (a stamp per reaction).
  const reactionsFound = new Uint32Array(pathways.length * slots);
  const reactionRecords: number[] = [];
  const byReaction = new Int32Array(reactionRows).fill(-1);
  const byReactionImportable = new Int32Array(reactionRows).fill(-1);
  let last = -1;
  for (const key of Float64Array.from(reactionKeys).sort()) {
    if (key === last) continue;
    last = key;
    const reaction = key % reactionRows;
    const rest = (key - reaction) / reactionRows;
    const resource = rest % mainResources;
    const pathway = (rest - resource) / mainResources;
    const at = (place[pathway] ?? 0) * slots;
    add(reactionsFound, at + 2 + resource);
    reactionRecords.push(place[pathway] ?? 0, resource, reaction);
    if (byReaction[reaction] !== pathway) {
      byReaction[reaction] = pathway;
      add(reactionsFound, at + SLOT.total);
    }
    if (!isAux(resource) && byReactionImportable[reaction] !== pathway) {
      byReactionImportable[reaction] = pathway;
      add(reactionsFound, at + SLOT.importable);
    }
  }

  // n per slot: the sample's main identifiers in the slot's resources, and the not found.
  const sampleSize = new Uint32Array(slots).fill(notFound.length);
  for (const resource of sampleResource) {
    add(sampleSize, 2 + resource);
    add(sampleSize, SLOT.total);
    if (!isAux(resource)) add(sampleSize, SLOT.importable);
  }

  // p-values where a slot found anything, for the slots a pathway has a counter in.
  const pValues = new Float64Array(pathways.length * slots).fill(Number.NaN);
  pathways.forEach((pathway, index) => {
    for (let slot = 0; slot < slots; slot += 1) {
      const k = entitiesFound[index * slots + slot] ?? 0;
      const present = s['pathways.present'][pathway * slots + slot] ?? 0;
      if (k === 0 || (present & PRESENT.counter) === 0) continue;
      const ratio = s['pathways.ratios'][(pathway * slots + slot) * RATIOS.length + ENTITIES_RATIO];
      pValues[index * slots + slot] = pValue(ratio ?? 0, sampleSize[slot] ?? 0, k);
    }
  });

  // FDRs per species' hierarchy and slot, over the pathways with a p-value there.
  const fdr = new Float64Array(pathways.length * slots).fill(Number.NaN);
  const bySpecies = new Map<number, number[]>();
  pathways.forEach((pathway, index) => {
    const own = s['pathways.species'][pathway] ?? 0;
    const list = bySpecies.get(own);
    if (list) list.push(index);
    else bySpecies.set(own, [index]);
  });
  for (const indices of bySpecies.values())
    for (let slot = 0; slot < slots; slot += 1) {
      const listed = indices.filter((index) => !Number.isNaN(pValues[index * slots + slot]));
      const fdrs = benjaminiHochberg(
        listed.map((index) => ({
          pValue: pValues[index * slots + slot] ?? 0,
          dbId: s['pathways.dbId'][pathways[index] ?? 0] ?? 0,
        }))
      );
      listed.forEach((index, i) => (fdr[index * slots + slot] = fdrs[i] ?? 0));
    }

  for (let i = 0; i < foundRecords.length; i += 4)
    foundRecords[i] = place[foundRecords[i] ?? 0] ?? 0;
  const found = grouped(pathways.length, 3, foundRecords);
  const reactions = grouped(pathways.length, 2, reactionRecords);
  return {
    notFound: Uint32Array.from(notFound),
    sampleResource: Uint32Array.from(sampleResource),
    sampleId: Uint32Array.from(sampleId),
    sampleSize,
    pathways,
    entitiesFound,
    reactionsFound,
    pValue: pValues,
    fdr,
    foundOffsets: found.offsets,
    found: found.values,
    reactionOffsets: reactions.offsets,
    reactions: reactions.values,
  };
}
