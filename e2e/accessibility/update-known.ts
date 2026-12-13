/**
 * Rewrites e2e/accessibility/known-problems.json from the last run of the
 * accessibility check (spec 038, T005), and never upward on its own.
 *
 *   npx playwright test e2e/accessibility/check.spec.ts --project=code
 *   node e2e/accessibility/update-known.ts
 *   node e2e/accessibility/update-known.ts --allow-rise "<reason, explained in the PR>"
 *
 * Each page and view the run measured takes the run's counts; a page or view it
 * did not measure (a run of a few pages, one shard) keeps the list's. A count
 * that would rise is refused, and nothing is written, unless `--allow-rise`
 * gives the reason. `reasons` beside a page's counts are kept as they are.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

type Counts = Record<string, number>;
type Entry = Record<string, Counts | Record<string, string>>;

const root = path.resolve(import.meta.dirname, '..', '..');
const KNOWN_FILE = path.join(import.meta.dirname, 'known-problems.json');
const RESULTS = path.join(root, 'test-results', 'accessibility');

const flag = process.argv.indexOf('--allow-rise');
const allowRise = flag >= 0 ? (process.argv[flag + 1] ?? '') : undefined;
if (allowRise !== undefined && !allowRise.trim()) {
  console.error('--allow-rise needs a reason: --allow-rise "<why>"');
  process.exit(2);
}

if (!existsSync(RESULTS) || readdirSync(RESULTS).length === 0) {
  console.error(`No results in ${path.relative(root, RESULTS)}: run the check first.`);
  process.exit(2);
}

const known = JSON.parse(readFileSync(KNOWN_FILE, 'utf8')) as Record<string, Entry>;
const rises: string[] = [];
let measured = 0;

for (const file of readdirSync(RESULTS)
  .filter((name) => name.endsWith('.json'))
  .sort()) {
  const key = file.replace(/--(desktop|phone)\.json$/, '');
  const views = JSON.parse(readFileSync(path.join(RESULTS, file), 'utf8')) as Record<
    string,
    Counts
  >;
  const entry: Entry = known[key] ?? {};
  for (const [view, counts] of Object.entries(views)) {
    measured += 1;
    const before = (entry[view] ?? {}) as Counts;
    for (const [rule, n] of Object.entries(counts))
      if (n > (before[rule] ?? 0))
        rises.push(`${key}, ${view}, ${rule}: ${before[rule] ?? 0} -> ${n}`);
    const kept = Object.fromEntries(
      Object.entries(counts)
        .filter(([, n]) => n > 0)
        .sort(([a], [b]) => (a < b ? -1 : 1))
    );
    if (Object.keys(kept).length) entry[view] = kept;
    else delete entry[view];
  }
  if (Object.keys(entry).length) known[key] = entry;
  else delete known[key];
}

if (rises.length && allowRise === undefined) {
  console.error(
    `Refused: ${rises.length} count(s) would rise, and the list only falls.\n\n` +
      rises.map((line) => `  ${line}`).join('\n') +
      '\n\nFix them, or pass --allow-rise "<reason>" and explain it in the pull request.'
  );
  process.exit(1);
}

/** Pages in name order, each page's views in name order, `reasons` last. */
const sorted = Object.fromEntries(
  Object.keys(known)
    .sort()
    .map((key) => {
      const entry = known[key] as Entry;
      const views = Object.keys(entry)
        .filter((name) => name !== 'reasons')
        .sort();
      return [
        key,
        Object.fromEntries([
          ...views.map((view) => [view, entry[view]]),
          ...(entry['reasons'] ? [['reasons', entry['reasons']]] : []),
        ]),
      ];
    })
);
writeFileSync(KNOWN_FILE, `${JSON.stringify(sorted, null, 2)}\n`);

let total = 0;
for (const entry of Object.values(sorted) as Entry[])
  for (const [view, counts] of Object.entries(entry))
    if (view !== 'reasons') for (const n of Object.values(counts)) total += Number(n);
console.log(
  `${path.relative(root, KNOWN_FILE)}: ${measured} page views read, ${total} elements listed` +
    (rises.length ? `; ${rises.length} rise(s) allowed: ${allowRise}` : '')
);
