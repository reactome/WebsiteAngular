#!/usr/bin/env node
/**
 * The corpus's synthetic sets (spec 040 T006, contracts/replay-harness.md): a
 * seeded sample of a species' identifiers, written as a submission the
 * services read, and committed, so a replay never depends on running this.
 *
 * - `--data` is an identifier snapshot (corpus/inputs/identifiers/): one
 *   identifier per line, `#` lines its provenance. It is the release's
 *   identifiers as far as this repository holds them, until T007's `dump`
 *   gives them all.
 * - `--size` identifiers are drawn without replacement, in the order drawn,
 *   by a 32-bit generator (mulberry32) seeded with `--seed`: the same
 *   snapshot, seed and size give the same bytes, on any machine.
 * - `--columns C` makes an expression set: C columns of values in [-10, 10],
 *   two decimals, drawn after the identifiers.
 * - The file is `<species>-s<seed>-n<size>[-c<columns>].txt` in `--out`, its
 *   first line its name as the sample's header (`#<name>`, then the columns).
 *   Its name holds everything that made it, so a spec regenerates each
 *   committed set and compares the bytes.
 *
 * Usage:
 *   node tools/analysis-gateway/replay/generate.ts --data SNAPSHOT \
 *     --species NAME --seed N --size K [--columns C] --out DIR
 * Exit: 3 usage; 2 an error (a snapshot smaller than the size, an
 * identifier given twice); 0 written.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { isEntry } from '../../../scripts/is-entry.mjs';
import { repeated } from './cli.ts';

/** What makes a set: its species, seed, size and expression columns (0: none). */
export interface SetSpec {
  species: string;
  seed: number;
  size: number;
  columns: number;
}

/** A snapshot's identifiers, in its order: `#` lines and blank lines skipped, one given twice refused. */
export function identifiersOf(snapshot: string): string[] {
  const ids = snapshot
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
  const twice = ids.find((id, i) => ids.indexOf(id) !== i);
  if (twice !== undefined) throw new Error(`the snapshot gives ${twice} twice`);
  return ids;
}

/** mulberry32: a uniform double in [0, 1) per call, from 32-bit integer steps only. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** A set's file name, which says everything that made it. */
export const setName = ({ species, seed, size, columns }: SetSpec) =>
  `${species}-s${seed}-n${size}${columns ? `-c${columns}` : ''}.txt`;

/** The spec a set's file name holds, or undefined for a name setName does not make. */
export function specOf(name: string): SetSpec | undefined {
  const match = /^([a-z]+)-s(\d+)-n(\d+)(?:-c(\d+))?\.txt$/.exec(name);
  if (!match) return undefined;
  const [, species = '', seed, size, columns] = match;
  return { species, seed: Number(seed), size: Number(size), columns: Number(columns ?? 0) };
}

/** The set's text: its header, then a line per identifier drawn. */
export function synthetic(ids: readonly string[], spec: SetSpec): string {
  if (spec.size < 1 || spec.size > ids.length)
    throw new Error(`a set of ${spec.size} from a snapshot of ${ids.length}`);
  const next = generator(spec.seed);
  const pool = [...ids];
  for (let i = 0; i < spec.size; i++) {
    const j = i + Math.floor(next() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j] ?? '', pool[i] ?? ''];
  }
  const columns = Array.from({ length: spec.columns }, (_, c) => `c${c + 1}`);
  const header = [`#${setName(spec).slice(0, -'.txt'.length)}`, ...columns].join('\t');
  const lines = pool
    .slice(0, spec.size)
    .map((id) => [id, ...columns.map(() => (next() * 20 - 10).toFixed(2))].join('\t'));
  return `${[header, ...lines].join('\n')}\n`;
}

// Started directly rather than imported by a test (by its real path).
if (isEntry(import.meta.url)) {
  const usage: () => never = () => {
    console.error(
      'usage: generate.ts --data SNAPSHOT --species NAME --seed N --size K [--columns C] --out DIR'
    );
    process.exit(3);
  };
  let parsed;
  try {
    parsed = parseArgs({
      tokens: true,
      options: {
        data: { type: 'string' },
        species: { type: 'string' },
        seed: { type: 'string' },
        size: { type: 'string' },
        columns: { type: 'string' },
        out: { type: 'string' },
      },
    });
  } catch {
    usage();
  }
  if (repeated(parsed.tokens)) usage();
  const { data, species, seed, size, columns = '0', out } = parsed.values;
  const whole = (text: string | undefined) => text !== undefined && /^\d{1,9}$/.test(text);
  if (
    !data ||
    !out ||
    !species ||
    !/^[a-z]+$/.test(species) ||
    !whole(seed) ||
    !whole(size) ||
    !whole(columns)
  )
    usage();
  const spec = { species, seed: Number(seed), size: Number(size), columns: Number(columns) };
  try {
    const file = path.join(out, setName(spec));
    writeFileSync(file, synthetic(identifiersOf(readFileSync(data, 'utf8')), spec));
    console.log(`${file}: ${spec.size} identifiers`);
  } catch (error) {
    console.error(`generate.ts: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}
