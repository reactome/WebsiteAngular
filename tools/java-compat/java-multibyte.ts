/**
 * The multi-byte charsets outside the UTF family that Node's TextDecoder
 * also reads (GBK, GB2312, GB18030, Big5, Big5-HKSCS, EUC-JP, EUC-KR,
 * x-windows-949, Shift_JIS, windows-31j), read by TextDecoder exactly
 * where it reads as the service's JDK 11 does, and refused anywhere else
 * (spec 033 T024's fifth review, research R11).
 *
 * charset-multibyte.json, written by `record-decoding.ts multibyte`, lists
 * for each charset the units both decoders read alike, found by decoding
 * every byte, every two bytes, and every sequence of EUC-JP's three-byte and
 * GB18030's four-byte forms in the JDK (`new String` and a stream) and in
 * TextDecoder:
 *
 * - `singles`: the bytes each decoder reads alone, the same, whatever byte
 *   follows (the JDK's and TextDecoder's text for every byte after them is
 *   their own text and that byte's): ASCII, mostly, and a byte both replace
 *   with U+FFFD alike (GBK's FF);
 * - `units`: the sequences of two, three (EUC-JP's 8F) or four (GB18030)
 *   bytes that each decoder reads as one character, the same character,
 *   no shorter start of them being a character to either.
 *
 * A body that is a run of those units, each found where the one before
 * ends, is read unit by unit by both decoders (neither looks past a
 * character it has read, nor keeps state between characters), so it is
 * TextDecoder's text. Anything else -- a byte or sequence the two read
 * differently (a mapping, a replacement, how much a malformed sequence
 * takes), any other malformed sequence even where the two happen to agree,
 * a sequence cut short at the end -- is undefined: node's own 415. The walk is linear,
 * each unit found by its bytes in a bitmap. java-decoding.spec.ts holds
 * every unit, in one body per charset, and random bodies to the JDK's text.
 *
 * Moved unchanged from tools/content-node, where record-decoding.ts and the
 * specs stay, with java-charsets.ts, which reads through it (spec 040
 * T032a). It reads charset-multibyte.json beside it with node:fs, so it is
 * not one of the browser-safe modules (boundaries.spec.ts).
 */
import { readFileSync } from 'node:fs';

/** A charset as charset-multibyte.json records it. */
interface Recorded {
  /** The name TextDecoder reads it by. */
  decoder: string;
  /** A bitmap of the bytes read alone, 64 hexadecimal digits, byte 0's bit the lowest of the first. */
  singles: string;
  /**
   * The units by their length, each a list of runs over the unit's key
   * (unitKey): the gap from the previous run's end, then the run's length.
   */
  units: Partial<Record<'2' | '3' | '4', number[]>>;
}

/** A charset's units as bitmaps, made once from what was recorded. */
interface Reader {
  decoder: TextDecoder;
  singles: Uint8Array;
  units: Partial<Record<2 | 3 | 4, Uint8Array>>;
}

/** How many keys each length of unit has (unitKey). */
const KEYS = { 2: 0x10000, 3: 0x10000, 4: 126 * 10 * 126 * 10 } as const;

let recorded: Record<string, Recorded> | undefined;
const readers = new Map<string, Reader>();

/** A set of `size` keys, from runs as Recorded's `units` holds them. */
function bitmap(size: number, runs: number[] = []): Uint8Array {
  const bits = new Uint8Array(Math.ceil(size / 8));
  let key = 0;
  for (let at = 0; at + 1 < runs.length; at += 2) {
    key += runs[at] as number;
    for (const end = key + (runs[at + 1] as number); key < end; key += 1)
      bits[key >> 3] = (bits[key >> 3] as number) | (1 << (key & 7));
  }
  return bits;
}

const has = (bits: Uint8Array, key: number) =>
  (((bits[key >> 3] as number) >> (key & 7)) & 1) === 1;

/**
 * What was recorded, or nothing under another ICU than the one it was
 * recorded with (TextDecoder is ICU's): its mappings may have moved, so
 * past ASCII these charsets are node's 415 until `record-decoding.ts
 * multibyte` is run again, never other text. Said once, on first use.
 */
function recordedFor(icu: string | undefined): Record<string, Recorded> {
  const file = JSON.parse(
    readFileSync(new URL('./charset-multibyte.json', import.meta.url), 'utf8')
  ) as { icu: string; charsets: Record<string, Recorded> };
  if (file.icu === icu) return file.charsets;
  console.warn(
    `charset-multibyte.json was recorded with ICU ${file.icu}, not ${String(icu)}: GBK, Big5, Shift_JIS and the like are read as ASCII only until record-decoding.ts multibyte is run again`
  );
  return {};
}

/** The reader for a charset by its canonical Java name, or undefined where none was recorded. */
function readerFor(name: string): Reader | undefined {
  recorded ??= recordedFor(process.versions['icu']);
  const charset = recorded[name];
  if (!charset) return undefined;
  let reader = readers.get(name);
  if (!reader) {
    const singles = new Uint8Array(32);
    for (let at = 0; at < 32; at += 1)
      singles[at] = Number.parseInt(charset.singles.slice(2 * at, 2 * at + 2), 16);
    reader = {
      decoder: new TextDecoder(charset.decoder),
      singles,
      units: Object.fromEntries(
        (['2', '3', '4'] as const)
          .filter((length) => charset.units[length])
          .map((length) => [Number(length), bitmap(KEYS[length], charset.units[length])])
      ),
    };
    readers.set(name, reader);
  }
  return reader;
}

/**
 * A unit's key, or -1 where the bytes cannot be one of that length: two
 * bytes as a 16-bit number; EUC-JP's three, 8F and two more, by the two;
 * GB18030's four (81-FE, 30-39, 81-FE, 30-39) by their place in that range.
 */
function unitKey(bytes: ArrayLike<number>, at: number, length: 2 | 3 | 4): number {
  const byte = (offset: number) => bytes[at + offset] as number;
  if (length === 2) return (byte(0) << 8) | byte(1);
  if (length === 3) return byte(0) === 0x8f ? (byte(1) << 8) | byte(2) : -1;
  const [b1, b2, b3, b4] = [byte(0), byte(1), byte(2), byte(3)];
  if (b1 < 0x81 || b1 > 0xfe || b3 < 0x81 || b3 > 0xfe) return -1;
  if (b2 < 0x30 || b2 > 0x39 || b4 < 0x30 || b4 > 0x39) return -1;
  return (((b1 - 0x81) * 10 + (b2 - 0x30)) * 126 + (b3 - 0x81)) * 10 + (b4 - 0x30);
}

/**
 * The body in a recorded multi-byte charset, by its canonical Java name, as
 * the JDK reads it (`new String` and a stream alike), or undefined where
 * the body holds anything but the units both decoders read alike.
 */
export function multibyteText(name: string, body: Uint8Array): string | undefined {
  const reader = readerFor(name);
  if (!reader) return undefined;
  const { singles, units } = reader;
  for (let at = 0; at < body.length;) {
    const lead = body[at] as number;
    if (has(singles, lead)) {
      at += 1;
      continue;
    }
    let length: 2 | 3 | 4 | undefined;
    for (const candidate of [2, 3, 4] as const) {
      const bits = units[candidate];
      if (!bits || body.length - at < candidate) continue;
      const key = unitKey(body, at, candidate);
      if (key >= 0 && has(bits, key)) {
        length = candidate;
        break;
      }
    }
    if (length === undefined) return undefined;
    at += length;
  }
  return reader.decoder.decode(body);
}
