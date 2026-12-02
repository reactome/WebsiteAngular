/**
 * String.toUpperCase as the Java ContentService has it: JDK 11, the English
 * locale (spec 033 T022). interactor-core upper-cases every alias it gives
 * back (Interactor.setAlias), a custom upload's among them, and node's own
 * toUpperCase is its ICU's: a later Unicode, which differs from JDK 11's on
 * 184 code points (Georgian's Mkhedruli letters, U+10D0 on, have capitals
 * from Unicode 11; JDK 11 has Unicode 10 and leaves them as they are).
 *
 * The mapping is JDK 11's own, for every code point it changes
 * (upper-case-jdk11.json, written by snapshot-upper-case.ts on JDK 11), so it
 * does not move with node's ICU. Java upper-cases code point by code point in
 * this locale (no context, unlike lower case's final sigma), a code point
 * becoming one or more (ß is SS); a lone surrogate stays as it is.
 */
import { readFileSync } from 'node:fs';

/** upper-case-jdk11.json's mapping, read on first use. */
let upper: Map<string, string> | undefined;

function mapping(): Map<string, string> {
  if (upper) return upper;
  const read: unknown = JSON.parse(
    readFileSync(new URL('./upper-case-jdk11.json', import.meta.url), 'utf8')
  );
  const table = typeof read === 'object' && read !== null && 'upper' in read ? read.upper : null;
  if (typeof table !== 'object' || table === null)
    throw new Error('upper-case-jdk11.json holds no mapping');
  const entries = Object.entries(table);
  if (!entries.every((entry): entry is [string, string] => typeof entry[1] === 'string'))
    throw new Error('upper-case-jdk11.json: a mapping that is not text');
  upper = new Map(entries);
  return upper;
}

/** ASCII alone, which every Unicode version upper-cases alike. */
const ASCII = /^\p{ASCII}*$/u;

/** text.toUpperCase(Locale.ENGLISH) on JDK 11. */
export function javaUpperCase(text: string): string {
  if (ASCII.test(text)) return text.toUpperCase();
  const table = mapping();
  let out = '';
  // By code point: a pair of surrogates is one, a lone one itself.
  for (const point of text) out += table.get(point) ?? point;
  return out;
}
