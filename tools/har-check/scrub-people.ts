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
 * in place. A HAR that cannot be read stops the run before anything is
 * deleted: the bodies it points at could not be told apart from orphans.
 * Prints counts, never a name.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isEntry } from '../../scripts/is-entry.mjs';
import { isObject, parseJson, scrubBody, type Json, type JsonObject } from './people.ts';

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

/** One recorded body: where it is, the request it answered, and its bytes. */
export interface Recorded {
  where: string;
  /** The request's URL; empty for a body no HAR points at. */
  url: string;
  body: Buffer;
}

const sha1 = (bytes: Buffer): string => createHash('sha1').update(bytes).digest('hex');

/** The objects in an array, or none. */
const objectsIn = (value: Json | undefined): JsonObject[] =>
  Array.isArray(value) ? value.filter(isObject) : [];

const text = (value: Json | undefined): string | undefined =>
  typeof value === 'string' ? value : undefined;

/** A HAR's entries; a HAR that is not one stops everything. */
function entriesOf(file: string): { har: Json; entries: JsonObject[] } {
  const har = parseJson(readFileSync(file, 'utf8'));
  const log = isObject(har) ? har['log'] : undefined;
  const entries = isObject(log) ? log['entries'] : undefined;
  if (har === undefined || !Array.isArray(entries)) {
    throw new Error(`${path.basename(file)} is not a HAR; nothing was deleted`);
  }
  return { har, entries: objectsIn(entries) };
}

/** An entry's URL, and its response and content when it has both. */
function partsOf(entry: JsonObject) {
  const request = entry['request'];
  const response = entry['response'];
  const content = isObject(response) ? response['content'] : undefined;
  const url = (isObject(request) && text(request['url'])) || '';
  return isObject(response) && isObject(content) ? { url, response, content } : undefined;
}

/** A probe's URL, from its key (`GET /path?query`). */
const probeUrl = (asked: string): string => `http://recorded${asked.split(' ')[1] ?? ''}`;

const decode = (body: string, encoding: string | undefined): Buffer =>
  Buffer.from(body, encoding === 'base64' ? 'base64' : 'utf8');
const encode = (bytes: Buffer, encoding: string | undefined): string =>
  bytes.toString(encoding === 'base64' ? 'base64' : 'utf8');

/** Every body recorded in `dir`: beside a HAR, inline in one, a probe's, or no one's. */
export function recordedBodies(dir: string): Recorded[] {
  const found: Recorded[] = [];
  const referenced = new Set<string>();
  const names = readdirSync(dir).sort();
  for (const name of names.filter((f) => f.endsWith('.har'))) {
    entriesOf(path.join(dir, name)).entries.forEach((entry, i) => {
      const parts = partsOf(entry);
      if (!parts) return;
      const file = text(parts.content['_file']);
      const inline = text(parts.content['text']);
      if (file) {
        referenced.add(file);
        if (existsSync(path.join(dir, file))) {
          found.push({ where: file, url: parts.url, body: readFileSync(path.join(dir, file)) });
        }
      } else if (inline) {
        const body = decode(inline, text(parts.content['encoding']));
        found.push({ where: `${name} entry ${i}`, url: parts.url, body });
      }
    });
  }
  for (const name of names.filter((f) => f.endsWith('.api.json'))) {
    const probes = parseJson(readFileSync(path.join(dir, name), 'utf8'));
    for (const [asked, probe] of Object.entries(isObject(probes) ? probes : {})) {
      const body = isObject(probe) ? text(probe['body']) : undefined;
      if (!isObject(probe) || body === undefined) continue;
      found.push({
        where: `${name} ${asked}`,
        url: probeUrl(asked),
        body: decode(body, text(probe['encoding'])),
      });
    }
  }
  for (const name of names) {
    if (/\.(har|api\.json|stubs)$/.test(name) || referenced.has(name)) continue;
    found.push({ where: name, url: '', body: readFileSync(path.join(dir, name)) });
  }
  return found;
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
  const names = readdirSync(dir).sort();
  // Every HAR read before anything is written: one that cannot be read stops the run.
  const hars = names
    .filter((f) => f.endsWith('.har'))
    .map((name) => ({ file: path.join(dir, name), ...entriesOf(path.join(dir, name)) }));

  /** What a body file becomes when it answers `url`, by `url` and name. */
  const renamed = new Map<string, string>();
  const replaced = new Set<string>();
  const bodyName = (url: string, name: string): string => {
    const key = `${url}\n${name}`;
    const known = renamed.get(key);
    if (known !== undefined) return known;
    const file = path.join(dir, name);
    let target = name;
    if (existsSync(file)) {
      const body = readFileSync(file);
      const scrubbed = scrubBody(url, body);
      if (!scrubbed.equals(body)) {
        target = `${sha1(scrubbed)}${path.extname(name)}`;
        writeFileSync(path.join(dir, target), scrubbed);
        replaced.add(name);
      }
    }
    renamed.set(key, target);
    return target;
  };

  const referenced = new Set<string>();
  for (const { file, har, entries } of hars) {
    let changed = false;
    for (const entry of entries) {
      const parts = partsOf(entry);
      if (!parts) continue;
      const { url, response, content } = parts;
      const body = text(content['_file']);
      const inline = text(content['text']);
      const encoding = text(content['encoding']);
      if (body) {
        const target = bodyName(url, body);
        if (target !== body) {
          content['_file'] = target;
          setLength(response, readFileSync(path.join(dir, target)).length);
          changed = true;
        }
        referenced.add(target);
      } else if (inline) {
        const before = decode(inline, encoding);
        const after = scrubBody(url, before);
        if (!after.equals(before)) {
          content['text'] = encode(after, encoding);
          setLength(response, after.length);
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

  counts.files = replaced.size;
  for (const name of replaced) {
    if (!referenced.has(name) && existsSync(path.join(dir, name))) {
      unlinkSync(path.join(dir, name));
      counts.deleted += 1;
    }
  }

  for (const name of names.filter((f) => f.endsWith('.api.json'))) {
    const file = path.join(dir, name);
    const probes = parseJson(readFileSync(file, 'utf8'));
    if (!isObject(probes)) continue;
    let changed = false;
    for (const [asked, probe] of Object.entries(probes)) {
      const body = isObject(probe) ? text(probe['body']) : undefined;
      if (!isObject(probe) || body === undefined) continue;
      const encoding = text(probe['encoding']);
      const before = decode(body, encoding);
      const after = scrubBody(probeUrl(asked), before);
      if (!after.equals(before)) {
        probe['body'] = encode(after, encoding);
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
