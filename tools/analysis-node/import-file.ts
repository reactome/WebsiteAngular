/**
 * An imported result's file, read as the Java AnalysisService reads it
 * (spec 040 T039c, contracts/operations.md 18; T040's 19 reads a fetched
 * body the same way): AnalysisHelper's private
 * `getAnalysisStoredResult(InputStream, request)` (analysis-service
 * `9b147e1`), its text then imported as operation 17's body is.
 *
 * 1. Tika 2.0.0 names the file's type (java-compat's tika-sniff.ts), and
 *    the type is taken as a substring: naming `application/zip`, the zip's
 *    first entry (ZipInputStream), none a 415; naming `application/gzip` or
 *    `application/octet-stream`, the file as GZIPInputStream reads it (its
 *    members one after another, what follows them as it judges); else the
 *    file itself, taken only where the type names `text/plain` or
 *    `application/json`.
 * 2. The bytes are read as the JVM's default charset, UTF-8 (java-compat's
 *    javaUtf8). A zip's entry or a gzip's text is then named by Tika again,
 *    from the text's UTF-8 bytes (`json.getBytes()`), not the file's, and
 *    taken only as `text/plain` or `application/json`.
 * 3. Anything the JDK's readers refuse (an IOException: a ZipException,
 *    an EOFException) is Java's 415, as a type not taken is.
 *
 * Measured on JDK 11 with the service's own classes (java-probes/
 * UploadProbe.java, fixtures/upload-jdk11.json). Where this differs
 * (documentation/declared-differences.md): what a compressed file inflates
 * to is bounded (the caller's `limit`, the upload limit; Java has no bound),
 * and so is the number of a gzip's members (`GZIP_MEMBERS`; Java has none,
 * but overflows its stack on some 7,000 empty ones in a row), past either
 * the caller's 413; and a zip entry's name that is not UTF-8, which
 * ZipInputStream refuses with an IllegalArgumentException (Java's 500), is
 * a 415.
 *
 * The file is at most the upload limit, held whole as Java holds it
 * (`IOUtils.toByteArray`). Each deflate stream is inflated at once, zlib
 * stopping at the bound, nothing held past it: the work is at most the
 * bound's inflating and the members' headers, about a third of a second,
 * so it is done on the thread that asks, not stopped if the caller goes.
 */
import { crc32, inflateRawSync } from 'node:zlib';
import { javaUtf8 } from '../java-compat/java-decoding.ts';
import { SNIFFED_BYTES, sniffedType } from '../java-compat/tika-sniff.ts';

/**
 * Why a file is not read: Java's 415 (`unsupported`), or past a bound,
 * node's own: what it inflates to (`too-large`) or its gzip members
 * (`too-many-members`).
 */
type Refused = { readonly refused: 'unsupported' | 'too-large' | 'too-many-members' };
type FileRead = { readonly text: string } | Refused;

const UNSUPPORTED: Refused = { refused: 'unsupported' };
const TOO_LARGE: Refused = { refused: 'too-large' };
const TOO_MANY_MEMBERS: Refused = { refused: 'too-many-members' };

/**
 * The most gzip members a file may hold: a dozen times a BGZF file (blocks
 * of at most 64 KiB, one member each) of the 50 MB bound. Each member costs
 * a zlib stream; past the bound a file of empty members cost minutes.
 */
export const GZIP_MEMBERS = 10_000;

/** isAcceptedContentType: the type names one of them, as a substring. */
const names = (type: string, ...accepted: string[]) => accepted.some((a) => type.includes(a));
const isText = (type: string) => names(type, 'text/plain', 'application/json');

/**
 * Tika's type for a text's UTF-8 bytes, encoding only what it reads. The
 * text holds no lone surrogate (javaUtf8 makes none), and each unit is a
 * byte at least, so the units past the window cannot change it.
 */
const textType = (text: string) => sniffedType(Buffer.from(text.slice(0, SNIFFED_BYTES), 'utf8'));

/** The file's text, or why it is not read: what a compressed file inflates to at most `limit` bytes. */
export function readImportFile(file: Buffer, limit: number): FileRead {
  const type = sniffedType(file);
  if (!names(type, 'application/zip', 'application/gzip', 'application/octet-stream'))
    return isText(type) ? { text: javaUtf8(file) } : UNSUPPORTED;
  const inflated = names(type, 'application/zip') ? firstEntry(file, limit) : gunzip(file, limit);
  if ('refused' in inflated) return inflated;
  const text = javaUtf8(inflated.output);
  return isText(textType(text)) ? { text } : UNSUPPORTED;
}

/** What one deflate stream inflated to, and the input it took. */
type Inflated = { readonly output: Buffer; readonly consumed: number } | Refused;
/** The text's bytes, or why there are none. */
type Read = { readonly output: Buffer } | Refused;

/** A value with the members `inflateRawSync` gives with `info`. */
const isInfo = (value: unknown): value is { buffer: unknown; engine: { bytesWritten: unknown } } =>
  typeof value === 'object' &&
  value !== null &&
  'buffer' in value &&
  'engine' in value &&
  typeof value.engine === 'object' &&
  value.engine !== null &&
  'bytesWritten' in value.engine;

/**
 * One raw deflate stream from the start of `input` (Inflater with
 * `nowrap`): what it inflates to, at most `limit` bytes, and how many
 * bytes it took, the rest left; one cut short or malformed is an
 * IOException in Java.
 */
function inflateRaw(input: Buffer, limit: number): Inflated {
  let inflated: unknown;
  try {
    // zlib stops past maxOutputLength, which must be 1 at least; past `limit` is refused below.
    inflated = inflateRawSync(input, { info: true, maxOutputLength: Math.max(limit, 1) });
  } catch (failure) {
    const code = failure instanceof Error && 'code' in failure ? failure.code : undefined;
    return code === 'ERR_BUFFER_TOO_LARGE' ? TOO_LARGE : UNSUPPORTED;
  }
  if (!isInfo(inflated) || !Buffer.isBuffer(inflated.buffer))
    throw new Error('inflateRawSync gave no buffer and engine');
  const { buffer: output } = inflated;
  const consumed = inflated.engine.bytesWritten;
  if (typeof consumed !== 'number') throw new Error('inflateRawSync gave no bytesWritten');
  return output.length > limit ? TOO_LARGE : { output, consumed };
}

// -------------------------------------------------------------------- gzip

/** GZIPInputStream's buffer: InflaterInputStream fills it 512 bytes at a time. */
const READ = 512;
/** What readTrailer asks of the bytes buffered past a member before it looks for another (JDK 11). */
const TRAILER_AND_MORE = 26;

/**
 * GZIPInputStream.readHeader from `at`: the header's length, or null where
 * it throws (not gzip's magic, a method not deflate, cut short, the
 * header's CRC wrong). Its reserved flags are not looked at.
 */
function gzipHeader(file: Buffer, at: number): number | null {
  let p = at;
  const has = (n: number) => p + n <= file.length;
  if (!has(10) || file[p] !== 0x1f || file[p + 1] !== 0x8b || file[p + 2] !== 8) return null;
  const flags = file[p + 3] ?? 0;
  p += 10;
  if (flags & 4) {
    if (!has(2)) return null;
    p += 2 + file.readUInt16LE(p);
    if (p > file.length) return null;
  }
  for (const flag of [8, 16]) {
    if (!(flags & flag)) continue;
    const zero = file.indexOf(0, p);
    if (zero === -1) return null;
    p = zero + 1;
  }
  if (flags & 2) {
    if (!has(2) || file.readUInt16LE(p) !== (crc32(file.subarray(at, p)) & 0xffff)) return null;
    p += 2;
  }
  return p - at;
}

/**
 * The file as GZIPInputStream reads it to its end: each member's text,
 * its trailer checked (CRC and size), then another member where readTrailer
 * looks for one -- bytes past the trailer not yet read into the buffer, or
 * more than 26 there -- and finds a header; past the last member anything
 * that is no header is passed over, and a header whose member is cut short
 * or malformed throws. Where the buffer's reads end is followed, 512 bytes
 * a time from the header's end, as the JDK reads a byte array.
 */
function gunzip(file: Buffer, limit: number): Read {
  const header = gzipHeader(file, 0);
  if (header === null) return UNSUPPORTED;
  const outputs: Buffer[] = [];
  let size = 0;
  let start = header;
  let buffered = header;
  for (;;) {
    const inflated = inflateRaw(file.subarray(start), limit - size);
    if ('refused' in inflated) return inflated;
    const { output } = inflated;
    const end = start + inflated.consumed;
    if (end > buffered)
      buffered = Math.min(file.length, buffered + Math.ceil((end - buffered) / READ) * READ);
    if (
      end + 8 > file.length ||
      file.readUInt32LE(end) !== crc32(output) ||
      file.readUInt32LE(end + 4) !== output.length
    )
      return UNSUPPORTED;
    outputs.push(output);
    size += output.length;
    const unread = file.length - Math.max(buffered, end + 8);
    if (unread === 0 && buffered - end <= TRAILER_AND_MORE) break;
    const next = gzipHeader(file, end + 8);
    if (next === null) break;
    if (outputs.length === GZIP_MEMBERS) return TOO_MANY_MEMBERS;
    start = end + 8 + next;
    buffered = Math.max(buffered, start);
  }
  return {
    output: outputs.length === 1 ? (outputs[0] ?? Buffer.alloc(0)) : Buffer.concat(outputs, size),
  };
}

// --------------------------------------------------------------------- zip

const LOCAL_HEADER = 0x04034b50;
const DESCRIPTOR = 0x08074b50;
const ZIP64_MAGIC = 0xffffffff;
const STORED = 0;
const DEFLATED = 8;

/** A UTF-8 name as ZipCoder reads it: malformed, an IllegalArgumentException. */
const utf8Name = new TextDecoder('utf-8', { fatal: true });

/**
 * ZipInputStream's first entry, as IOUtils.toString reads it: none where
 * there is no local header at the file's start (getNextEntry's null, so the
 * text is null: Java's 415). Its
 * local header (readLOC: an encrypted entry, or a data descriptor on one
 * not deflated, refused; a ZIP64 extra field read where a size is
 * 0xFFFFFFFF), then its data: stored, the size's bytes; deflated, the
 * stream, then the sizes and CRC checked against the header's or the data
 * descriptor's (readEnd); another method refused when read.
 */
function firstEntry(file: Buffer, limit: number): Read {
  if (file.length < 30 || file.readUInt32LE(0) !== LOCAL_HEADER) return UNSUPPORTED;
  const flags = file.readUInt16LE(6);
  const method = file.readUInt16LE(8);
  const nameEnd = 30 + file.readUInt16LE(26);
  const dataStart = nameEnd + file.readUInt16LE(28);
  if (dataStart > file.length) return UNSUPPORTED;
  try {
    utf8Name.decode(file.subarray(30, nameEnd));
  } catch {
    return UNSUPPORTED;
  }
  const described = (flags & 8) !== 0;
  if (flags & 1 || (described && method !== DEFLATED)) return UNSUPPORTED;
  let crc = file.readUInt32LE(14);
  let compressed = file.readUInt32LE(18);
  let size = file.readUInt32LE(22);
  if (!described && (compressed === ZIP64_MAGIC || size === ZIP64_MAGIC)) {
    // ZipEntry.setExtra0: the ZIP64 field's sizes, when it holds both.
    for (let at = nameEnd; at + 4 < dataStart;) {
      const tag = file.readUInt16LE(at);
      const length = file.readUInt16LE(at + 2);
      at += 4;
      if (at + length > dataStart) break;
      if (tag === 1 && length >= 16) {
        // Java's longs: past 2^53 inexact here, but sign kept, and never equal to a length.
        size = Number(file.readBigInt64LE(at));
        compressed = Number(file.readBigInt64LE(at + 8));
      }
      at += length;
    }
  }
  if (method === STORED) {
    // No bytes to read: no CRC checked, and an empty text, Java's 415.
    if (size <= 0) return UNSUPPORTED;
    if (dataStart + size > file.length) return UNSUPPORTED;
    const output = file.subarray(dataStart, dataStart + size);
    if (output.length > limit) return TOO_LARGE;
    return crc32(output) === crc ? { output } : UNSUPPORTED;
  }
  if (method !== DEFLATED) return UNSUPPORTED;
  const inflated = inflateRaw(file.subarray(dataStart), limit);
  if ('refused' in inflated) return inflated;
  if (described) {
    // readEnd reads 16 bytes, its signature optional.
    const at = dataStart + inflated.consumed;
    if (at + 16 > file.length) return UNSUPPORTED;
    const signed = file.readUInt32LE(at) === DESCRIPTOR ? 4 : 0;
    crc = file.readUInt32LE(at + signed);
    compressed = file.readUInt32LE(at + signed + 4);
    size = file.readUInt32LE(at + signed + 8);
  }
  const { output } = inflated;
  const sound = size === output.length && compressed === inflated.consumed && crc === crc32(output);
  return sound ? { output } : UNSUPPORTED;
}
