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
 * - **Interactors** (T036), when asked for: each interactor of the
 *   identifier's interactor keys (`isoformKeys` again, over the interactors'
 *   keys), never projected, finds the identifier; in each pathway it has
 *   reactions in, for each main identifier it interacts with there, it is
 *   kept as (identifier, interactor, main identifier), with those reactions
 *   under the main identifier's resource, in the pathway and every ancestor
 *   (`PathwayNode.processInteractor`); and, in every pathway it is in, its
 *   accession under that resource joins the sample (`newSample`). Per slot,
 *   the interactors found are distinct accessions (`getInteractorsFound`),
 *   and the entities and interactors found together (`foundTotal`) each main
 *   resource's distinct identifiers and accessions, summed over the
 *   resources in the TOTALs (`getEntitiesAndInteractorsFound`).
 * - **p-values** (statistics.ts) where a slot found anything: k the found
 *   count, with interactors the entities and interactors found together,
 *   also in the TOTALs (fix (c), research R4: today's Java passes the
 *   TOTALs' entities alone); p the slot's entities ratio, or with
 *   interactors its interactors ratio (`setResultStatistics`), read from the
 *   data file.
 * - **FDRs** (statistics.ts) per species' hierarchy, as Java loops over them,
 *   in three kinds of list, each pathway once (fix (b)): each main resource's
 *   pathways with a p-value there, every pathway hit (TOTAL), and those with
 *   a p-value in an importable resource (the importable TOTAL).
 *
 * Expression values are averaged when a stored result is read (T037,
 * expression.ts), from what is found here and each identifier's values.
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
  /** Whether interactors are counted too (`includeInteractors`); not by default. */
  readonly interactors?: boolean | undefined;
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
  /**
   * Per pathway and slot: interactors found (distinct accessions), and
   * entities and interactors found together (`foundTotal`).
   */
  readonly interactorsFound: Uint32Array;
  readonly combinedFound: Uint32Array;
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
  /**
   * Per pathway, its interactors found: quadruples of the interactor (a row
   * of `interactors`), the main identifier it interacts with (its main
   * resource and identifier, a string index) and the submitted identifier
   * (its index), each once (`PathwayNodeData.interactors`).
   */
  readonly interactorOffsets: Uint32Array;
  readonly interactors: Uint32Array;
}

/** The counter slots every pathway has before its main resources'. */
export const SLOT = { total: 0, importable: 1 } as const;
/** `resources.kind` of an auxiliary main resource, which the importable TOTAL leaves out. */
const AUX_KIND = 2;
/** Where a slot's entities and interactors ratios lie among its ratios. */
const ENTITIES_RATIO = RATIOS.indexOf('entities');
const INTERACTORS_RATIO = RATIOS.indexOf('interactors');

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

/**
 * Records of `width` numbers, each once, ordered by their numbers in turn
 * (the first a pathway, so each pathway's records come together).
 */
function sortedUnique(records: number[], width: number): number[] {
  const compare = (a: number, b: number) => {
    for (let i = 0; i < width; i += 1) {
      const d = (records[a * width + i] ?? 0) - (records[b * width + i] ?? 0);
      if (d !== 0) return d;
    }
    return 0;
  };
  const order = Array.from({ length: records.length / width }, (_, r) => r).sort(compare);
  const unique: number[] = [];
  order.forEach((r, i) => {
    if (i > 0 && compare(order[i - 1] ?? 0, r) === 0) return;
    for (let j = 0; j < width; j += 1) unique.push(records[r * width + j] ?? 0);
  });
  return unique;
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
  const strings = s['strings.offsets'].length - 1;
  const withInteractors = request.interactors === true;
  const isAux = (resource: number) => s['resources.kind'][resource] === AUX_KIND;

  // 1. What each identifier reaches: a visit per entity left after projection,
  // as (identifier, key resource, entity, sample), and the sample's main
  // identifiers, each once by resource and identifier (newSample).
  const sampleIndex = new Map<number, number>();
  const sampleResource: number[] = [];
  const sampleId: number[] = [];
  const notFound: number[] = [];
  const visits: number[] = [];
  const pathwayCount = s['pathways.dbId'].length;
  const reactionKeys: number[] = [];
  const reactionKey = (pathway: number, resource: number, reaction: number) =>
    (pathway * mainResources + resource) * reactionRows + reaction;
  // With interactors, what `foundTotal` holds: (pathway, main resource, identifier or accession).
  const totalKeys: number[] = [];
  const totalKey = (pathway: number, resource: number, id: number) =>
    (pathway * mainResources + resource) * strings + id;
  // What each interactor found hits (PathwayNode.processInteractor): where it
  // has reactions, its pathway and every ancestor, under the resource of what
  // it interacts with there, as (pathway, interactor, resource, id, identifier).
  const interactorHit = new Uint8Array(pathwayCount);
  const interactorRecords: number[] = [];
  const sampleOf = (resource: number, id: number) => {
    const sampleKey = id * mainResources + resource;
    let sample = sampleIndex.get(sampleKey);
    if (sample === undefined) {
      sample = sampleResource.push(resource) - 1;
      sampleId.push(id);
      sampleIndex.set(sampleKey, sample);
    }
    return sample;
  };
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
      const sample = sampleOf(s['entities.resource'][node] ?? 0, s['entities.mainId'][node] ?? 0);
      visits.push(index, (pair - entity) / entities, node, sample);
    }
    if (withInteractors) {
      // IdentifiersMap<InteractorNode>.get: each interactor once (equal by accession).
      const interactors = new Set<number>();
      for (const key of isoformKeys(data, identifier, 'interactors')) {
        const values = row(
          s['interactors.entities.offsets'],
          s['interactors.entities.values'],
          key
        );
        for (let i = 1; i < values.length; i += 2) interactors.add(values[i] ?? 0);
      }
      for (const interactor of interactors) {
        const accession = s['interactors.accession'][interactor] ?? 0;
        const from = s['interactors.pathways.offsets'][interactor] ?? 0;
        const to = s['interactors.pathways.offsets'][interactor + 1] ?? 0;
        for (let at = from; at < to; at += 1) {
          const pairs = row(s['interactors.with.offsets'], s['interactors.with.values'], at);
          const reactions = row(
            s['interactors.reactions.offsets'],
            s['interactors.reactions.values'],
            at
          );
          const leaf = s['interactors.pathways.values'][at] ?? 0;
          const ancestors = row(
            s['pathways.ancestors.offsets'],
            s['pathways.ancestors.values'],
            leaf
          );
          // The accession and the reactions go under each resource once, whatever it interacts with there.
          const resources = new Set<number>();
          for (let i = 0; i + 1 < pairs.length; i += 2) {
            const resource = pairs[i] ?? 0;
            found = true;
            sampleOf(resource, accession);
            if (reactions.length === 0) continue;
            const first = !resources.has(resource);
            resources.add(resource);
            for (let a = -1; a < ancestors.length; a += 1) {
              const pathway = a < 0 ? leaf : (ancestors[a] ?? 0);
              interactorHit[pathway] = 1;
              interactorRecords.push(pathway, interactor, resource, pairs[i + 1] ?? 0, index);
              if (!first) continue;
              totalKeys.push(totalKey(pathway, resource, accession));
              for (const reaction of reactions)
                reactionKeys.push(reactionKey(pathway, resource, reaction));
            }
          }
        }
      }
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
  const counts = new Uint32Array(pathwayCount * slots);
  const stamp = () => new Int32Array(pathwayCount).fill(-1);
  const [bySample, byId, byIdImportable, byVisit] = [stamp(), stamp(), stamp(), stamp()];
  const foundRecords: number[] = [];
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
          if (withInteractors) totalKeys.push(totalKey(pathway, resource, id));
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
          reactionKeys.push(reactionKey(pathway, resource, reaction));
      }
    }
  });

  // The pathways hit (`hasResult`), and each one's place in the result.
  const place = new Int32Array(pathwayCount).fill(-1);
  const hitRows: number[] = [];
  bySample.forEach((sample, pathway) => {
    if (sample >= 0 || interactorHit[pathway]) place[pathway] = hitRows.push(pathway) - 1;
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

  // Interactors found per slot: distinct interactors (by accession) of what
  // they interact with in the slot's resources. The records, each once, come
  // by pathway, interactor and resource.
  const interactorsFound = new Uint32Array(pathways.length * slots);
  const interactorList = sortedUnique(interactorRecords, 5);
  let importableCounted = false;
  for (let i = 0; i < interactorList.length; i += 5) {
    const pathway = interactorList[i] ?? 0;
    const interactor = interactorList[i + 1] ?? 0;
    const resource = interactorList[i + 2] ?? 0;
    const at = (place[pathway] ?? 0) * slots;
    const same = i > 0 && interactorList[i - 5] === pathway && interactorList[i - 4] === interactor;
    if (!same) {
      add(interactorsFound, at + SLOT.total);
      importableCounted = false;
    }
    if (same && interactorList[i - 3] === resource) continue;
    add(interactorsFound, at + 2 + resource);
    if (!isAux(resource) && !importableCounted) {
      importableCounted = true;
      add(interactorsFound, at + SLOT.importable);
    }
  }

  // Entities and interactors found together (`foundTotal`): per main resource
  // its distinct identifiers and accessions; without interactors, its main
  // identifiers. Summed over the main resources in the TOTALs, the importable
  // one without the auxiliary ones.
  const combinedFound = new Uint32Array(pathways.length * slots);
  if (withInteractors) {
    let before = -1;
    for (const key of Float64Array.from(totalKeys).sort()) {
      if (key === before) continue;
      before = key;
      const rest = (key - (key % strings)) / strings;
      const resource = rest % mainResources;
      add(combinedFound, (place[(rest - resource) / mainResources] ?? 0) * slots + 2 + resource);
    }
  } else
    for (let at = 0; at < entitiesFound.length; at += slots)
      combinedFound.set(entitiesFound.subarray(at + 2, at + slots), at + 2);
  for (let at = 0; at < combinedFound.length; at += slots)
    for (let resource = 0; resource < mainResources; resource += 1) {
      const count = combinedFound[at + 2 + resource] ?? 0;
      add(combinedFound, at + SLOT.total, count);
      if (!isAux(resource)) add(combinedFound, at + SLOT.importable, count);
    }

  // n per slot: the sample's main identifiers in the slot's resources, and the not found.
  const sampleSize = new Uint32Array(slots).fill(notFound.length);
  for (const resource of sampleResource) {
    add(sampleSize, 2 + resource);
    add(sampleSize, SLOT.total);
    if (!isAux(resource)) add(sampleSize, SLOT.importable);
  }

  // p-values where a slot found anything, for the slots a pathway has a
  // counter in; with interactors, k counts them too, in the TOTALs as well
  // (fix (c)), and p is the interactors ratio.
  const pValues = new Float64Array(pathways.length * slots).fill(Number.NaN);
  const kOf = withInteractors ? combinedFound : entitiesFound;
  const ratioAt = withInteractors ? INTERACTORS_RATIO : ENTITIES_RATIO;
  pathways.forEach((pathway, index) => {
    for (let slot = 0; slot < slots; slot += 1) {
      const k = kOf[index * slots + slot] ?? 0;
      const present = s['pathways.present'][pathway * slots + slot] ?? 0;
      if (k === 0 || (present & PRESENT.counter) === 0) continue;
      const ratio = s['pathways.ratios'][(pathway * slots + slot) * RATIOS.length + ratioAt];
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
  for (let i = 0; i < interactorList.length; i += 5)
    interactorList[i] = place[interactorList[i] ?? 0] ?? 0;
  const interactors = grouped(pathways.length, 4, interactorList);
  return {
    notFound: Uint32Array.from(notFound),
    sampleResource: Uint32Array.from(sampleResource),
    sampleId: Uint32Array.from(sampleId),
    sampleSize,
    pathways,
    entitiesFound,
    reactionsFound,
    interactorsFound,
    combinedFound,
    pValue: pValues,
    fdr,
    foundOffsets: found.offsets,
    found: found.values,
    reactionOffsets: reactions.offsets,
    reactions: reactions.values,
    interactorOffsets: interactors.offsets,
    interactors: interactors.values,
  };
}
