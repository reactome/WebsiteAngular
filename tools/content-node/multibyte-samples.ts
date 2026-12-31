/**
 * Random bodies in the multi-byte charsets java-multibyte.ts reads, the
 * same for a seed every time: what `record-decoding.ts multibyte` has the
 * JDK decode, and java-decoding.spec.ts holds node to (spec 033 T024's
 * fifth review). Most are runs of the units charset-multibyte.json lists,
 * which node reads; the rest carry noise -- a byte at random, a lead byte
 * and any byte after it, a lead cut off at the end -- which node must
 * either read as the JDK does or refuse. Their sizes run from one byte past
 * the JDK's 8,192-byte stream buffer, several times over, so a character is
 * cut by the buffer's edge.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/** A small seeded generator (mulberry32), so a run can be repeated. */
export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Recorded {
  singles: string;
  units: Partial<Record<'2' | '3' | '4', number[]>>;
}

/** A unit's bytes from its key (java-multibyte.ts's unitKey, reversed). */
export function unitBytes(length: 2 | 3 | 4, key: number): number[] {
  if (length === 2) return [key >> 8, key & 0xff];
  if (length === 3) return [0x8f, key >> 8, key & 0xff];
  const b4 = key % 10;
  const b3 = Math.floor(key / 10) % 126;
  const b2 = Math.floor(key / 1260) % 10;
  const b1 = Math.floor(key / 12600);
  return [b1 + 0x81, b2 + 0x30, b3 + 0x81, b4 + 0x30];
}

/**
 * The sequences DecodeProbe --enumerate gives, by kind, and how many: every
 * byte (`1`), every two (`2`), 8F and every two after it (`3-8f`), and
 * GB18030's three- and four-byte ranges, 81-FE 30-39 81-FE [30-39].
 */
export const KINDS = {
  '1': 0x100,
  '2': 0x10000,
  '3-8f': 0x10000,
  '3-gb': 126 * 10 * 126,
  '4-gb': 126 * 10 * 126 * 10,
};
export type Kind = keyof typeof KINDS;

/** The bytes of a kind's sequence by its place in DecodeProbe's order. */
export function kindBytes(kind: Kind, at: number): number[] {
  switch (kind) {
    case '1':
      return [at];
    case '2':
      return [at >> 8, at & 0xff];
    case '3-8f':
      return [0x8f, at >> 8, at & 0xff];
    case '3-gb':
      return [0x81 + Math.floor(at / 1260), 0x30 + (Math.floor(at / 126) % 10), 0x81 + (at % 126)];
    case '4-gb':
      return unitBytes(4, at);
  }
}

/** A random body, and whether it is only units both decoders read alike (`clean`). */
export interface Sample {
  bytes: Buffer;
  clean: boolean;
}

/** `count` random bodies in `charset` (a canonical Java name in charset-multibyte.json), from `seed`. */
export function multibyteSamples(charset: string, count: number, seed: number): Sample[] {
  const recorded = (
    JSON.parse(
      readFileSync(new URL('../java-compat/charset-multibyte.json', import.meta.url), 'utf8')
    ) as {
      charsets: Record<string, Recorded>;
    }
  ).charsets[charset];
  if (!recorded) throw new Error(`no recorded charset ${charset}`);
  const singles: number[] = [];
  const others: number[] = [];
  for (let byte = 0; byte < 256; byte += 1)
    (((Number.parseInt(recorded.singles.slice(2 * (byte >> 3), 2 * (byte >> 3) + 2), 16) >>
      (byte & 7)) &
      1) ===
    1
      ? singles
      : others
    ).push(byte);
  // Each length of unit as likely as another, so GB18030's two-byte ones are not lost among its four-byte ones.
  const units: [length: 2 | 3 | 4, keys: number[]][] = [];
  for (const length of [2, 3, 4] as const) {
    const runs = recorded.units[String(length) as '2' | '3' | '4'];
    if (!runs) continue;
    const keys: number[] = [];
    let key = 0;
    for (let at = 0; at + 1 < runs.length; at += 2) {
      key += runs[at] as number;
      for (const end = key + (runs[at + 1] as number); key < end; key += 1) keys.push(key);
    }
    units.push([length, keys]);
  }
  const next = random(seed);
  const pick = <T>(list: T[]) => list[Math.floor(next() * list.length)] as T;
  return Array.from({ length: count }, () => {
    const roll = next();
    const size =
      roll < 0.6
        ? 1 + Math.floor(next() * 64)
        : roll < 0.9
          ? 65 + Math.floor(next() * 4032)
          : 8192 + Math.floor(next() * 16384);
    const clean = next() < 0.5;
    const noise = clean ? 0 : ([0.002, 0.02, 0.1][Math.floor(next() * 3)] as number);
    const bytes: number[] = [];
    while (bytes.length < size) {
      if (next() < noise) {
        const kind = next();
        if (kind < 0.4) bytes.push(Math.floor(next() * 256));
        else bytes.push(pick(others), Math.floor(next() * 256));
      } else if (next() < 0.3) bytes.push(pick(singles));
      else {
        const [length, keys] = pick(units);
        bytes.push(...unitBytes(length, pick(keys)));
      }
    }
    if (!clean && next() < 0.2) bytes.push(pick(others));
    return { bytes: Buffer.from(bytes), clean };
  });
}

/** The SHA-256 of samples' bytes and kinds, its first 12 digits: that a seed still draws the same. */
export function samplesHash(samples: Sample[]): string {
  const hash = createHash('sha256');
  for (const { bytes, clean } of samples)
    hash.update(`${String(bytes.length)} ${String(clean)} `).update(bytes);
  return hash.digest('hex').slice(0, 12);
}
