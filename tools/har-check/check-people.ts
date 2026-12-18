/**
 * Refuses e2e recordings that name a real person (people.ts): the same check
 * as people.spec.ts, run before a commit on the recordings as staged
 * (lint-staged hides what is not staged while it runs), so a recording a
 * stopped `npm run e2e:record` left unscrubbed is not committed, not only
 * not merged.
 *
 *     node tools/har-check/check-people.ts [--dir e2e/har]
 *
 * Names the file and the JSON path (or the field), never the value.
 */
import path from 'node:path';
import { isEntry } from '../../scripts/is-entry.mjs';
import { realPeopleInBody } from './people.ts';
import { recordedBodies } from './scrub-people.ts';

/** Every name a recorded body in `dir` gives that is not a placeholder's, by where. */
export const realPeopleIn = (dir: string): string[] =>
  recordedBodies(dir).flatMap(({ where, url, body }) =>
    realPeopleInBody(url, body).map((found) => `${where} ${found}`)
  );

if (isEntry(import.meta.url)) {
  // The folder is read whole: lint-staged's file names after it are not read.
  const at = process.argv.indexOf('--dir');
  const dir = path.resolve(
    (at > 0 ? process.argv[at + 1] : undefined) ??
      path.join(import.meta.dirname, '..', '..', 'e2e', 'har')
  );
  const found = realPeopleIn(dir);
  if (found.length > 0) {
    console.error(
      `${found.length} name fields in the recordings are not placeholders, e.g.:\n` +
        found
          .slice(0, 10)
          .map((where) => `  ${where}`)
          .join('\n') +
        '\nRun node tools/har-check/scrub-people.ts, then stage the recordings again.'
    );
    process.exit(1);
  }
}
