/**
 * The `species` parameter of operations 3, 4, 5 and 7 (spec 040 T033b-2b),
 * as analysis-service `9b147e1`'s `AnalysisHelper.getSpeciesList` reads it
 * and analysis-core `74e3ffe`'s `filterPathways` applies it: null or empty,
 * no list; otherwise split at `,` (Java's split, trailing empty parts gone),
 * each part trimmed (String.trim) with runs of two or more spaces made one,
 * then found as graph-core's `SpeciesService.getSpecies(Object)` finds it,
 * and those not found dropped. An empty list filters nothing
 * (`species.isEmpty()`); otherwise a pathway is kept when its species
 * `isA` one of them: the same database id, or the same taxonomy id
 * (`Objects.equals`, so two without one match).
 *
 * `getSpecies`, read from graph-core 3.0.0-SNAPSHOT's bytecode (the jar
 * analysis-service ships): empty is none; all digits
 * (`StringUtils.isNumeric`, any script's) a taxonomy id as written, then a
 * database id by `Long.valueOf`, whose overflow is Java's
 * NumberFormatException (its 500; here `SpeciesPastLong`, the caller's 400,
 * declared); anything else lower-cased, each run of `_` and space made one
 * space, capitalised (`StringUtils.capitalize`), and matched against a
 * Species' names.
 *
 * Found among the data file's species (those with a hierarchy or an entity),
 * not the graph's, and by the one name the data file gives each (the
 * species' display name, the first of its names): another of its names, or a
 * species only the graph holds, is not found here (declared).
 */
import { javaNumeric, javaSplit, javaTrim, asciiDigits } from '../java-compat/java-strings.ts';
import type { AnalysisData } from './core/data.ts';

/** A species as `SpeciesNode.isA` compares it. */
export interface SpeciesRef {
  readonly dbId: number;
  readonly taxId: string;
}

/** A part `Long.valueOf` refuses: Java's NumberFormatException, the caller's 400 here. */
export class SpeciesPastLong extends Error {
  constructor(part: string) {
    super(`'${part}' is no species: a database id must be at most 9223372036854775807`);
    this.name = 'SpeciesPastLong';
  }
}

const LONG_MAX = 9223372036854775807n;

/** Character.toTitleCase where it is not toUpperCase: the four digraph letters. */
const TITLE_CASE: Readonly<Record<string, string>> = {
  Ǆ: 'ǅ',
  ǅ: 'ǅ',
  ǆ: 'ǅ',
  Ǉ: 'ǈ',
  ǈ: 'ǈ',
  ǉ: 'ǈ',
  Ǌ: 'ǋ',
  ǋ: 'ǋ',
  ǌ: 'ǋ',
  Ǳ: 'ǲ',
  ǲ: 'ǲ',
  ǳ: 'ǲ',
};

/**
 * `StringUtils.capitalize` (commons-lang3): the first code point in title
 * case (Character.toTitleCase), the rest as they are. Title case is upper
 * case but for the digraphs above; a letter whose upper case is more than
 * one letter (ß, ŉ) stays as it is, as toTitleCase leaves it. The Greek
 * letters with iota subscript, which Java title-cases to one letter, stay as
 * they are here: the result is only compared with the data file's species
 * names, none of which begins with one. content-node's `javaCapitalize`
 * (pathways-events-endpoints.ts), copied; owed to java-compat.
 */
function capitalised(text: string): string {
  if (text === '') return text;
  const first = String.fromCodePoint(text.codePointAt(0) ?? 0);
  const upper = first.toUpperCase();
  const title = TITLE_CASE[first] ?? ([...upper].length === 1 ? upper : first);
  return title + text.slice(first.length);
}

/** The data file's species row `getSpecies` finds for one part, or undefined. */
function found(data: AnalysisData, part: string): number | undefined {
  const s = data.sections;
  const rows = s['species.dbId'].length;
  const at = (test: (row: number) => boolean) => {
    for (let row = 0; row < rows; row += 1) if (test(row)) return row;
    return undefined;
  };
  if (part === '') return undefined;
  if (javaNumeric(part)) {
    const byTaxId = at((row) => data.string(s['species.taxId'][row] ?? 0) === part);
    if (byTaxId !== undefined) return byTaxId;
    const dbId = BigInt(asciiDigits(part));
    if (dbId > LONG_MAX) throw new SpeciesPastLong(part);
    return at((row) => BigInt(s['species.dbId'][row] ?? 0) === dbId);
  }
  const name = capitalised(part.toLowerCase().replace(/[_ ]+/g, ' '));
  return at((row) => data.string(s['species.name'][row] ?? 0) === name);
}

/** The species a found row is, as `isA` compares it. */
function ref(data: AnalysisData, row: number): SpeciesRef {
  const s = data.sections;
  return {
    dbId: s['species.dbId'][row] ?? 0,
    taxId: data.string(s['species.taxId'][row] ?? 0),
  };
}

/** `trim().replaceAll("  +", " ")`, as both of AnalysisHelper's lookups read a part. */
const tidied = (part: string) => javaTrim(part).replace(/ {2,}/g, ' ');

/**
 * `AnalysisHelper.getSpecies` (operation 22's path): the species found, or
 * undefined; `SpeciesPastLong` for a database id past a Long.
 */
export function speciesOf(data: AnalysisData, species: string): SpeciesRef | undefined {
  const row = found(data, tidied(species));
  return row === undefined ? undefined : ref(data, row);
}

/**
 * `getSpeciesList`: null for no list (the parameter absent or empty), else
 * the species found, each part in turn; `SpeciesPastLong` for a part whose
 * database id is past a Long.
 */
export function speciesList(data: AnalysisData, species: string | null): SpeciesRef[] | null {
  if (species === null || species === '') return null;
  const list: SpeciesRef[] = [];
  for (const each of javaSplit(species, ',')) {
    const row = found(data, tidied(each));
    if (row !== undefined) list.push(ref(data, row));
  }
  return list;
}
