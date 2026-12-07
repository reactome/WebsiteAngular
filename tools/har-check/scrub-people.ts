/**
 * Put placeholder people in the e2e recordings (people.ts says why and how).
 *
 * Run by `npm run e2e:record` after every recording, and safe to run on its
 * own, as often as you like:
 *
 *     node tools/har-check/scrub-people.ts [e2e/har]
 *
 * Playwright names each response body it keeps beside a HAR by the SHA-1 of
 * its content. A body that changes is written under its new hash, every HAR
 * that pointed at the old one is pointed at the new one, and the old file is
 * deleted once nothing points at it. A recorded Content-Length is set to the
 * new length (one for a compressed body is left: replay drops both). Inline
 * bodies and the probe recordings beside the HARs (`.api.json`) are rewritten
 * in place. Prints counts, never a name.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isEntry } from '../../scripts/is-entry.mjs';
import { isObject, parseJson, scrubText, type Json, type JsonObject } from './people.ts';

export interface Scrubbed {
  /** Bodies kept beside the HARs that changed, so were renamed. */
  files: number;
  /** HARs rewritten: a renamed body, or an inline body changed. */
  hars: number;
  /** Inline bodies changed. */
  inline: number;
  /** Probe recordings (`.api.json`) changed. */
  probes: number;
  /** Old bodies deleted once nothing referenced them. */
  deleted: number;
}

const sha1 = (text: string): string => createHash('sha1').update(text).digest('hex');

/** A recording's JSON, or nothing when the file is not JSON. */
function readJson(file: string): Json | undefined {
  return parseJson(readFileSync(file, 'utf8'));
}

/** The objects in an array, or none. */
const objectsIn = (value: Json | undefined): JsonObject[] =>
  Array.isArray(value) ? value.filter(isObject) : [];

const text = (value: Json | undefined): string | undefined =>
  typeof value === 'string' ? value : undefined;

/** Text that may be base64, scrubbed and encoded as it was; undefined if unchanged. */
function scrubEncoded(text: string, encoding: string | undefined): string | undefined {
  const base64 = encoding === 'base64';
  const plain = base64 ? Buffer.from(text, 'base64').toString('utf8') : text;
  // Base64 that is not UTF-8 is not JSON either: leave it.
  if (base64 && Buffer.from(plain, 'utf8').toString('base64') !== text) return undefined;
  const scrubbed = scrubText(plain);
  if (scrubbed === plain) return undefined;
  return base64 ? Buffer.from(scrubbed, 'utf8').toString('base64') : scrubbed;
}

/** The length a body now has, where the recording declared one and replay could read it. */
function setLength(response: JsonObject, bytes: number): void {
  const headers = objectsIn(response['headers']);
  const named = (header: JsonObject) => text(header['name'])?.toLowerCase();
  if (headers.some((h) => named(h) === 'content-encoding')) return;
  for (const header of headers) {
    if (named(header) === 'content-length') header['value'] = String(bytes);
  }
}

export function scrubRecordings(dir: string): Scrubbed {
  const counts: Scrubbed = { files: 0, hars: 0, inline: 0, probes: 0, deleted: 0 };
  /** Old body name to new, or to itself when it names nobody. */
  const renamed = new Map<string, string>();
  const bodyName = (name: string): string => {
    const known = renamed.get(name);
    if (known !== undefined) return known;
    const file = path.join(dir, name);
    let target = name;
    if (existsSync(file)) {
      const text = readFileSync(file, 'utf8');
      const scrubbed = scrubText(text);
      if (scrubbed !== text) {
        target = `${sha1(scrubbed)}${path.extname(name)}`;
        writeFileSync(path.join(dir, target), scrubbed);
        counts.files += 1;
      }
    }
    renamed.set(name, target);
    return target;
  };

  const referenced = new Set<string>();
  const names = readdirSync(dir).sort();
  for (const name of names.filter((f) => f.endsWith('.har'))) {
    const file = path.join(dir, name);
    const har = readJson(file);
    const log = isObject(har) ? har['log'] : undefined;
    let changed = false;
    for (const entry of objectsIn(isObject(log) ? log['entries'] : undefined)) {
      const response = entry['response'];
      const content = isObject(response) ? response['content'] : undefined;
      if (!isObject(response) || !isObject(content)) continue;
      const body = text(content['_file']);
      const inline = text(content['text']);
      const encoding = text(content['encoding']);
      if (body) {
        const target = bodyName(body);
        if (target !== body) {
          content['_file'] = target;
          setLength(response, readFileSync(path.join(dir, target)).length);
          changed = true;
        }
        referenced.add(target);
      } else if (inline) {
        const scrubbed = scrubEncoded(inline, encoding);
        if (scrubbed !== undefined) {
          content['text'] = scrubbed;
          setLength(
            response,
            encoding === 'base64'
              ? Buffer.from(scrubbed, 'base64').length
              : Buffer.byteLength(scrubbed)
          );
          counts.inline += 1;
          changed = true;
        }
      }
    }
    if (changed) {
      writeFileSync(file, JSON.stringify(har));
      counts.hars += 1;
    }
  }

  for (const [from, to] of renamed) {
    if (from !== to && !referenced.has(from) && existsSync(path.join(dir, from))) {
      unlinkSync(path.join(dir, from));
      counts.deleted += 1;
    }
  }

  for (const name of names.filter((f) => f.endsWith('.api.json'))) {
    const file = path.join(dir, name);
    const probes = readJson(file);
    if (!isObject(probes)) continue;
    let changed = false;
    for (const probe of Object.values(probes)) {
      const body = isObject(probe) ? text(probe['body']) : undefined;
      if (!isObject(probe) || body === undefined) continue;
      const scrubbed = scrubEncoded(body, text(probe['encoding']));
      if (scrubbed !== undefined) {
        probe['body'] = scrubbed;
        changed = true;
      }
    }
    if (changed) {
      // As e2e/support/backend.ts writes it.
      writeFileSync(file, JSON.stringify(probes, null, 0));
      counts.probes += 1;
    }
  }
  return counts;
}

if (isEntry(import.meta.url)) {
  const dir = path.resolve(
    process.argv[2] ?? path.join(import.meta.dirname, '..', '..', 'e2e', 'har')
  );
  const done = scrubRecordings(dir);
  console.log(
    `Placeholder people: ${done.files} bodies renamed, ${done.inline} inline bodies and ` +
      `${done.probes} probe recordings rewritten, ${done.hars} recordings repointed, ` +
      `${done.deleted} old bodies deleted.`
  );
}
