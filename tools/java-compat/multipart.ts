/**
 * A multipart request body read as the Java ContentService's multipart
 * resolver reads it (spec 033 T024): Spring 5.3.24's CommonsMultipartResolver
 * over commons-fileupload 1.4, with the request's character encoding UTF-8,
 * as Spring Boot's CharacterEncodingFilter forces it. Written from those
 * libraries' sources (the release jars' own), step for step:
 *
 * - **The boundary** (FileUploadBase.getBoundary): the Content-Type's
 *   parameters as ParameterParser splits them, on whichever of `;` and `,`
 *   comes first; the last `boundary` wins, an empty one or one with no
 *   value is none; its characters taken as ISO-8859-1 bytes (`?` for one
 *   past U+00FF). Longer than 4,091 bytes, MultipartStream refuses it.
 * - **The walk** (MultipartStream): every delimiter is found as
 *   skipPreamble finds it, since FileItemIteratorImpl never stops using it:
 *   the next `--boundary` anywhere, then LF, or CRLF, for a part; anything
 *   else ends the body, with no fault. A part's headers end at the first
 *   CRLFCRLF as readHeaders' naive matcher finds it (a CR before the end
 *   hides it), within 10,240 bytes; its content at the next CRLF
 *   `--boundary`.
 * - **The headers** (getParsedHeaders), read as UTF-8 by the JDK's decoder:
 *   lines on CRLF, a line starting with a blank or tab folded onto the one
 *   before with one space, each split at its first `:` and trimmed as
 *   String.trim trims, names in lower case, the first of a name the one
 *   read.
 * - **A part's field and file names** (getFieldName, getFileName): the
 *   Content-Disposition, starting `form-data` (or, for a file name,
 *   `attachment`) in any case, read by ParameterParser on `;`: a name up to
 *   `=` or `;`, a value up to a `;` outside quotes (a backslash escaping a
 *   quote, never removed), each trimmed of Java's whitespace, one pair of
 *   quotes removed, RFC 2047 encoded words decoded (MimeUtility), names in
 *   lower case, the last of a name kept. Only `name` and `filename` are
 *   asked for: RFC 5987's `filename*` is an attribute of its own, never a
 *   file name. A `filename` with no value is the empty name.
 * - **A part of type multipart/mixed** under a field name is read into: its
 *   own boundary, which must be as long as the body's, then its parts that
 *   have a file name, each a file of that field, until its end; then the
 *   body's next delimiter. Where the body ended it, the stream's buffer is
 *   as 1.4 leaves it: a search that found nothing leaves its last bytes
 *   (up to the boundary's length and four) to be searched again for the
 *   body's boundary, and a delimiter at the very end leaves the buffer
 *   broken, an ArrayIndexOutOfBoundsException at the next search.
 *
 * What fails, as Java fails it: a FileUploadException (no boundary, a
 * boundary too long, headers not ended, content not ended by a delimiter,
 * a nested boundary of another length), which Spring answers as its
 * MultipartException, "Failed to parse multipart servlet request; nested
 * exception is " and the exception; or a NullPointerException (a nested part
 * with no boundary), which the service answers as its own.
 *
 * Every scan is an index loop or Buffer.indexOf, each starting past the
 * last, and a part's headers are read within their 10,240 bytes, so the
 * reading is linear in the body; only the parts' places are given back,
 * never their bytes.
 *
 * Moved unchanged from tools/content-node, where its specs and its Java
 * probe (record-multipart.ts) stay, to be shared with the analysis service
 * (spec 040 T032a). It uses Node's Buffer, so it is not one of the
 * browser-safe modules (boundaries.spec.ts).
 */
import { type MediaType, givenParameters, mediaType } from './spring-text.ts';
import { javaCharsetName, javaDecode } from './java-charsets.ts';
import { isJavaWhitespace, javaTrim } from './java-strings.ts';
import { javaUtf8 } from './java-decoding.ts';

/** An exception thrown out of the resolver, as Java names it, and its message. */
export interface JavaThrown {
  exception: string;
  message: string | null;
}

/** One item of the body, in its order (FileItemStreamImpl): its content is body[start, end). */
export interface MultipartPart {
  field: string;
  /** Null for a form field; a file's name as getFileName gives it. */
  fileName: string | null;
  contentType: string | null;
  start: number;
  end: number;
}

/**
 * How the body was read: whole, each part told to `onPart`; or the
 * FileUploadException that stopped it, as Spring nests it in its message
 * (`failure`); or another exception thrown through (`thrown`).
 */
export type MultipartVerdict = { read: true } | { failure: string } | { thrown: JavaThrown };

const UPLOAD_EXCEPTION = 'org.apache.commons.fileupload.FileUploadException';
/** Streams.copy's failure while an item is read (parseRequest's IOFileUploadException). */
const COPY_EXCEPTION = 'org.apache.commons.fileupload.FileUploadBase$IOFileUploadException';
const INVALID_TYPE = 'org.apache.commons.fileupload.FileUploadBase$InvalidContentTypeException';
const ENDED = 'Stream ended unexpectedly';

/** Spring's MultipartException message for a FileUploadException `failure`. */
export const multipartFailureMessage = (failure: string) =>
  `Failed to parse multipart servlet request; nested exception is ${failure}`;

/** MultipartStream.HEADER_PART_SIZE_MAX. */
const PART_HEADERS_MAX = 10_240;
/** MultipartStream's DEFAULT_BUFSIZE, which a boundary and its CRLF `--` must fit within, with a byte to spare. */
const BUFFER_SIZE = 4096;
const CR = 0x0d;
const LF = 0x0a;
const DASH = 0x2d;

/** A UnsupportedEncodingException out of MimeUtility.decodeText: ParameterParser keeps the value as it was. */
class Undecodable extends Error {}
/** A ParseException out of MimeUtility.decodeWord: the word is kept as it is. */
class NotEncoded extends Error {}

const LINEAR_WHITESPACE = ' \t\r\n';
/** MimeUtility's own names for some charsets, before Java's are asked. */
const MIME_TO_JAVA: Record<string, string> = {
  'iso-2022-cn': 'ISO2022CN',
  'iso-2022-kr': 'ISO2022KR',
  'utf-8': 'UTF8',
  utf8: 'UTF8',
  'ja_jp.iso2022-7': 'ISO2022JP',
  'ja_jp.eucjp': 'EUCJIS',
  'euc-kr': 'KSC5601',
  euckr: 'KSC5601',
  'us-ascii': 'ISO-8859-1',
  'x-us-ascii': 'ISO-8859-1',
};

/** A charset node cannot read a header's encoded word in as Java would: node's own refusal. */
class UnreadableCharset extends Error {
  readonly charset: string;
  constructor(charset: string) {
    super(`This service cannot read a header in ${charset}`);
    this.charset = charset;
  }
}

/** Base64Decoder.decode: invalid bytes skipped, padding checked per four, the rest refused. */
function base64(data: number[]): number[] {
  const out: number[] = [];
  const cache: number[] = [];
  for (const byte of data) {
    const d = base64Value(byte);
    if (d === -1) continue;
    cache.push(d);
    if (cache.length === 4) {
      const [b1 = 0, b2 = 0, b3 = 0, b4 = 0] = cache;
      if (b1 === -2 || b2 === -2) throw new Undecodable();
      out.push(((b1 << 2) | (b2 >> 4)) & 0xff);
      if (b3 !== -2) {
        out.push(((b2 << 4) | (b3 >> 2)) & 0xff);
        if (b4 !== -2) out.push(((b3 << 6) | b4) & 0xff);
      } else if (b4 !== -2) throw new Undecodable();
      cache.length = 0;
    }
  }
  if (cache.length !== 0) throw new Undecodable();
  return out;
}

/** A Base64 character's value, -2 for the pad, -1 for any other byte. */
function base64Value(byte: number): number {
  if (byte >= 0x41 && byte <= 0x5a) return byte - 0x41;
  if (byte >= 0x61 && byte <= 0x7a) return byte - 0x61 + 26;
  if (byte >= 0x30 && byte <= 0x39) return byte - 0x30 + 52;
  if (byte === 0x2b) return 62;
  if (byte === 0x2f) return 63;
  return byte === 0x3d ? -2 : -1;
}

/** A hexadecimal digit's value as Character.digit(c, 16) gives it for an ASCII byte, or -1. */
function hexValue(byte: number): number {
  if (byte >= 0x30 && byte <= 0x39) return byte - 0x30;
  if (byte >= 0x41 && byte <= 0x46) return byte - 0x41 + 10;
  if (byte >= 0x61 && byte <= 0x66) return byte - 0x61 + 10;
  return -1;
}

/** QuotedPrintableDecoder.decode: `_` a space, `=XX` a byte, `=CRLF` nothing. */
function quotedPrintable(data: number[]): number[] {
  const out: number[] = [];
  let at = 0;
  while (at < data.length) {
    const ch = data[at++] ?? 0;
    if (ch === 0x5f) out.push(0x20);
    else if (ch === 0x3d) {
      if (at + 1 >= data.length) throw new Undecodable();
      const b1 = data[at++] ?? 0;
      const b2 = data[at++] ?? 0;
      if (b1 === CR) {
        if (b2 !== LF) throw new Undecodable();
      } else {
        const c1 = hexValue(b1);
        const c2 = hexValue(b2);
        if (c1 === -1 || c2 === -1) throw new Undecodable();
        out.push((c1 << 4) | c2);
      }
    } else out.push(ch);
  }
  return out;
}

/** String.getBytes(charset) for a charset of single bytes up to `max`: each code point past it one `?`. */
function narrowBytes(text: string, max: number): number[] {
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    bytes.push(code <= max ? code : 0x3f);
  }
  return bytes;
}

/** MimeUtility.decodeWord: an RFC 2047 encoded word decoded, or why not. */
function decodeWord(word: string): string {
  const charsetAt = word.indexOf('?', 2);
  if (charsetAt === -1) throw new NotEncoded();
  const charset = word.slice(2, charsetAt).toLowerCase();
  const encodingAt = word.indexOf('?', charsetAt + 1);
  if (encodingAt === -1) throw new NotEncoded();
  const encoding = word.slice(charsetAt + 1, encodingAt);
  const textAt = word.indexOf('?=', encodingAt + 1);
  if (textAt === -1) throw new NotEncoded();
  const encoded = word.slice(encodingAt + 1, textAt);
  if (encoded.length === 0) return '';
  const data = narrowBytes(encoded, 0x7f);
  let decoded: number[];
  if (encoding === 'B') decoded = base64(data);
  else if (encoding === 'Q') decoded = quotedPrintable(data);
  else throw new Undecodable();
  const name = MIME_TO_JAVA[charset] ?? charset;
  const text = javaDecode(Buffer.from(decoded), name);
  if (text === null) throw new Undecodable();
  if (text === undefined) throw new UnreadableCharset(javaCharsetName(name) ?? name);
  return text;
}

/**
 * MimeUtility.decodeText: each word that is an RFC 2047 encoded word
 * decoded, the blanks between two such words dropped; a word that is not
 * one kept. Undecodable (the whole value kept as it was) for an encoding
 * but B or Q, a word that does not decode, or a charset Java does not have.
 */
function decodeText(text: string): string {
  if (!text.includes('=?')) return text;
  const end = text.length;
  let at = 0;
  let blankStart = -1;
  let blankEnd = -1;
  let previousEncoded = false;
  let decoded = '';
  while (at < end) {
    if (LINEAR_WHITESPACE.includes(text.charAt(at))) {
      blankStart = at;
      while (at < end && LINEAR_WHITESPACE.includes(text.charAt(at))) at += 1;
      // Java records where the blanks end only when a word follows.
      if (at < end) blankEnd = at;
      continue;
    }
    const wordStart = at;
    while (at < end && !LINEAR_WHITESPACE.includes(text.charAt(at))) at += 1;
    const word = text.slice(wordStart, at);
    if (word.startsWith('=?')) {
      try {
        const decodedWord = decodeWord(word);
        if (!previousEncoded && blankStart !== -1) {
          decoded += text.slice(blankStart, blankEnd);
          blankStart = -1;
        }
        previousEncoded = true;
        decoded += decodedWord;
        continue;
      } catch (failure) {
        if (!(failure instanceof NotEncoded)) throw failure;
      }
    }
    if (blankStart !== -1) {
      decoded += text.slice(blankStart, blankEnd);
      blankStart = -1;
    }
    previousEncoded = false;
    decoded += word;
  }
  return decoded;
}

/** ParameterParser.getToken: [from, to) trimmed of Java's whitespace, one pair of quotes removed if `quoted`; null if empty. */
function token(text: string, from: number, to: number, quoted: boolean): string | null {
  let start = from;
  let end = to;
  while (start < end && isJavaWhitespace(text.charCodeAt(start))) start += 1;
  while (end > start && isJavaWhitespace(text.charCodeAt(end - 1))) end -= 1;
  if (quoted && end - start >= 2 && text.charAt(start) === '"' && text.charAt(end - 1) === '"') {
    start += 1;
    end -= 1;
  }
  return end > start ? text.slice(start, end) : null;
}

/**
 * Where a part's encoded word was in a charset this cannot read as Java
 * does: its name, the first such. The walk goes on regardless, as nothing
 * in it turns on a decoded value (only on whether there is one, which
 * Java's decoding never changes), so Java's own failure, if any, is known.
 */
interface Unreadable {
  charset?: string;
}

/**
 * ParameterParser.parse(text, separator) with lower-case names: each
 * name's last value (null for none), names as Java lower-cases them. A
 * value is decoded as MimeUtility.decodeText decodes it, or kept as it is
 * where that fails. A value in a charset this cannot read is kept as it is
 * and told to `unreadable`; without one, it throws UnreadableCharset.
 */
function parameters(
  text: string,
  separator: string,
  unreadable?: Unreadable
): Map<string, string | null> {
  const found = new Map<string, string | null>();
  const end = text.length;
  let at = 0;
  while (at < end) {
    const nameStart = at;
    while (at < end && text.charAt(at) !== '=' && text.charAt(at) !== separator) at += 1;
    const name = token(text, nameStart, at, false);
    let value: string | null = null;
    if (at < end && text.charAt(at) === '=') {
      at += 1;
      const valueStart = at;
      let quoted = false;
      let escaped = false;
      while (at < end) {
        const char = text.charAt(at);
        if (!quoted && char === separator) break;
        if (!escaped && char === '"') quoted = !quoted;
        escaped = !escaped && char === '\\';
        at += 1;
      }
      value = token(text, valueStart, at, true);
      if (value !== null)
        try {
          value = decodeText(value);
        } catch (failure) {
          if (failure instanceof UnreadableCharset && unreadable)
            unreadable.charset ??= failure.charset;
          else if (!(failure instanceof Undecodable)) throw failure;
        }
    }
    if (at < end && text.charAt(at) === separator) at += 1;
    if (name !== null && name.length > 0) found.set(name.toLowerCase(), value);
  }
  return found;
}

/** ParameterParser.parse(text, [';', ',']): split on whichever of the two comes first, `;` if neither. */
function typeParameters(contentType: string): Map<string, string | null> {
  const semicolon = contentType.indexOf(';');
  const comma = contentType.indexOf(',');
  const separator = comma !== -1 && (semicolon === -1 || comma < semicolon) ? ',' : ';';
  return parameters(contentType, separator);
}

/** FileUploadBase.getBoundary: the type's last `boundary`, as ISO-8859-1 bytes, or null. */
export function multipartBoundary(contentType: string): Buffer | null {
  const boundary = typeParameters(contentType).get('boundary');
  return boundary ? Buffer.from(narrowBytes(boundary, 0xff)) : null;
}

/**
 * Where the headers of the part starting at `part` end (their CRLFCRLF's
 * first byte), as MultipartStream.readHeaders finds them: byte by byte,
 * starting again on any byte that does not continue the match, without
 * trying that byte; the failure's message where they do not end within
 * 10,240 bytes, or before the body does.
 */
function partHeadersEnd(body: Buffer, part: number): number | string {
  let matched = 0;
  const last = Math.min(body.length, part + PART_HEADERS_MAX);
  for (let at = part; at < last; at += 1) {
    const byte = body[at];
    if (byte === (matched % 2 === 0 ? CR : LF)) matched += 1;
    else matched = 0;
    if (matched === 4) return at - 3;
  }
  return body.length - part > PART_HEADERS_MAX
    ? `Header section has more than ${String(PART_HEADERS_MAX)} bytes (maybe it is not properly terminated)`
    : ENDED;
}

/**
 * FileUploadBase.getParsedHeaders: each header's first value, by its name
 * in lower case, a line beginning with a blank or tab folded onto the one
 * before. Undefined where Java's parseEndOfLine would throw
 * (IllegalStateException), which readHeaders' CRLFCRLF never leaves.
 */
function parsedHeaders(text: string): Map<string, string> | undefined {
  const headers = new Map<string, string>();
  const length = text.length;
  const endOfLine = (from: number) => {
    let index = from;
    for (;;) {
      const offset = text.indexOf('\r', index);
      if (offset === -1 || offset + 1 >= length) return -1;
      if (text.charAt(offset + 1) === '\n') return offset;
      index = offset + 1;
    }
  };
  let start = 0;
  for (;;) {
    let end = endOfLine(start);
    if (end === -1) return undefined;
    if (start === end) break;
    let header = text.slice(start, end);
    start = end + 2;
    while (start < length) {
      let nonBlank = start;
      while (nonBlank < length && (text.charAt(nonBlank) === ' ' || text.charAt(nonBlank) === '\t'))
        nonBlank += 1;
      if (nonBlank === start) break;
      end = endOfLine(nonBlank);
      if (end === -1) return undefined;
      header += ` ${text.slice(nonBlank, end)}`;
      start = end + 2;
    }
    const colon = header.indexOf(':');
    if (colon !== -1) {
      const name = javaTrim(header.slice(0, colon)).toLowerCase();
      if (!headers.has(name)) headers.set(name, javaTrim(header.slice(colon + 1)));
    }
  }
  return headers;
}

/** Whether a header's value, in lower case as Java makes it, starts with `prefix` (ASCII). */
const startsLower = (value: string, prefix: string) => value.toLowerCase().startsWith(prefix);

/** FileUploadBase.getFieldName: a form-data part's `name`, trimmed, or null. */
function fieldName(disposition: string | undefined, unreadable?: Unreadable): string | null {
  if (disposition === undefined || !startsLower(disposition, 'form-data')) return null;
  const name = parameters(disposition, ';', unreadable).get('name');
  return name == null ? null : javaTrim(name);
}

/** FileUploadBase.getFileName: a form-data or attachment part's `filename`, trimmed, "" for one with no value, or null. */
function fileName(disposition: string | undefined, unreadable?: Unreadable): string | null {
  if (
    disposition === undefined ||
    !(startsLower(disposition, 'form-data') || startsLower(disposition, 'attachment'))
  )
    return null;
  const found = parameters(disposition, ';', unreadable);
  if (!found.has('filename')) return null;
  const name = found.get('filename');
  return name == null ? '' : javaTrim(name);
}

/**
 * The body read as FileUploadBase.parseRequest reads it, each item told to
 * `onPart` in order, as described above; its verdict. An encoded word in a
 * charset this cannot read as Java does throws UnreadableCharset: in a
 * boundary always, as the walk turns on it; in a part's field or file name
 * only without `unreadable`, else it is told there, the name kept as sent,
 * and the walk goes on to Java's verdict.
 */
export function readMultipart(
  body: Buffer,
  contentType: string,
  onPart: (part: MultipartPart) => void = () => undefined,
  unreadable?: Unreadable
): MultipartVerdict {
  const failed = (exception: string, message: string) => ({ failure: `${exception}: ${message}` });
  const outer = multipartBoundary(contentType);
  if (outer === null)
    return failed(
      UPLOAD_EXCEPTION,
      'the request was rejected because no multipart boundary was found'
    );
  if (outer.length + 4 + 1 > BUFFER_SIZE)
    return failed(INVALID_TYPE, 'The boundary specified in the Content-type header is too long');
  let boundary = outer;
  /** The field a part of type multipart/mixed is read for (currentFieldName), or null. */
  let mixedField: string | null = null;
  let head = 0;
  const delimiterOf = (bytes: Buffer) => Buffer.concat([Buffer.from([CR, LF, DASH, DASH]), bytes]);
  let delimiter = delimiterOf(boundary);
  for (;;) {
    // skipPreamble: the next `--boundary`, then readBoundary.
    const found = body.indexOf(delimiter.subarray(2), head);
    let nextPart = false;
    /** How the body's end stopped this search, if it did: MultipartStream's buffer as it leaves it. */
    let ended: 'searching' | 'reading' | null = null;
    if (found === -1) {
      ended = 'searching';
      // The search leaves its last bytes in the buffer (its pad, at most
      // keepRegion: the boundary and CRLF--), which the next search reads again.
      head = Math.max(head, body.length - (outer.length + 4));
    } else {
      const at = found + delimiter.length - 2;
      if (at >= body.length) ended = 'reading';
      else if (body[at] === LF) {
        nextPart = true;
        head = at + 1;
      } else if (at + 1 >= body.length) ended = 'reading';
      else {
        nextPart = body[at] === CR && body[at + 1] === LF;
        head = at + 2;
      }
    }
    if (!nextPart) {
      if (mixedField === null) return { read: true };
      // readByte, finding the end, leaves the buffer's tail at -1, and the
      // next search copies -1 bytes (MultipartStream, 1.4).
      if (ended === 'reading')
        return {
          thrown: {
            exception: 'java.lang.ArrayIndexOutOfBoundsException',
            message: 'arraycopy: length -1 is negative',
          },
        };
      boundary = outer;
      delimiter = delimiterOf(boundary);
      mixedField = null;
      continue;
    }
    const end = partHeadersEnd(body, head);
    if (typeof end === 'string') return failed(UPLOAD_EXCEPTION, end);
    const headers = parsedHeaders(javaUtf8(body.subarray(head, end + 4)));
    if (headers === undefined)
      return {
        thrown: {
          exception: 'java.lang.IllegalStateException',
          message: 'Expected headers to be terminated by an empty line.',
        },
      };
    head = end + 4;
    const disposition = headers.get('content-disposition');
    const type = headers.get('content-type') ?? null;
    let item: { field: string; fileName: string | null } | null = null;
    if (mixedField === null) {
      const field = fieldName(disposition, unreadable);
      if (field !== null) {
        if (type !== null && startsLower(type, 'multipart/mixed')) {
          const inner = multipartBoundary(type);
          if (inner === null)
            return { thrown: { exception: 'java.lang.NullPointerException', message: null } };
          if (inner.length !== outer.length)
            return failed(UPLOAD_EXCEPTION, 'The length of a boundary token cannot be changed');
          mixedField = field;
          boundary = inner;
          delimiter = delimiterOf(boundary);
          continue;
        }
        item = { field, fileName: fileName(disposition, unreadable) };
      }
    } else {
      const name = fileName(disposition, unreadable);
      if (name !== null) item = { field: mixedField, fileName: name };
    }
    // The item's content, or a part discarded, up to the next delimiter.
    const close = body.indexOf(delimiter, head);
    if (close === -1)
      return item
        ? failed(COPY_EXCEPTION, `Processing of multipart/form-data request failed. ${ENDED}`)
        : failed(UPLOAD_EXCEPTION, ENDED);
    if (item) onPart({ ...item, contentType: type, start: head, end: close });
    head = close;
  }
}

/** A form as Spring's DefaultMultipartHttpServletRequest has it, for the upload: what the controller asks for. */
interface MultipartForm {
  /** The values of the fields asked for, by name, each in order and decoded in its part's charset. */
  fields: Map<string, string[]>;
  /** The first file of the `file` field (getFile("file")): its name as getFileName gives it, its content's place. */
  file: { fileName: string; start: number; end: number } | null;
}

/**
 * What readForm gives: the form, or why Java has none, or node's own
 * refusal (`unreadable`, a charset), with the form the walk found (not where
 * the boundary's encoded word stopped it). Under `unreadable` only its `file`
 * is to be trusted, which Java asks for before any field's value: `fields`
 * leaves out each value it could not read.
 */
export type FormRead =
  | { form: MultipartForm }
  | { failure: string }
  | { thrown: JavaThrown }
  | { unreadable: string; form?: MultipartForm };

/**
 * The body read as CommonsMultipartResolver.resolveMultipart reads it: the
 * multipart walk (readMultipart), then each form field's charset as
 * parseFileItems takes it, in order, from the part's Content-Type when it
 * has text (MediaType's, so a type MediaType refuses throws its
 * InvalidMediaTypeException, an IllegalArgumentException), else UTF-8.
 * `unreadable` (node's own) where a part's encoded field or file name, or
 * a field asked for (`fields`: content-node's `name`, the analysis
 * service's flags), is in a charset this cannot read as Java does (readerFor:
 * a multi-byte charset with bytes past ASCII), once Java's verdict is known
 * to be none of the others; or where the boundary's encoded word is, which
 * the walk cannot go on without.
 */
export function readForm(body: Buffer, contentType: string, fields: readonly string[]): FormRead {
  const form: MultipartForm = { fields: new Map(), file: null };
  let refused: JavaThrown | undefined;
  const inNames: Unreadable = {};
  let unreadable: string | undefined;
  let verdict: MultipartVerdict;
  try {
    verdict = readMultipart(
      body,
      contentType,
      (part) => {
        if (part.fileName !== null) {
          if (part.field === 'file' && form.file === null)
            form.file = { fileName: part.fileName, start: part.start, end: part.end };
          return;
        }
        if (refused) return;
        let charset = 'UTF-8';
        const type = part.contentType;
        if (type !== null && [...type].some((c) => !isJavaWhitespace(c.charCodeAt(0)))) {
          const media: MediaType | string = mediaType(type);
          if (typeof media === 'string') {
            refused = {
              exception: 'org.springframework.http.InvalidMediaTypeException',
              message: media,
            };
            return;
          }
          // MediaType.getCharset: the last parameter spelt exactly `charset`.
          const named = givenParameters(type, type.indexOf(';')).get('charset');
          if (named !== undefined) charset = javaCharsetName(unquoted(named)) ?? charset;
        }
        if (!fields.includes(part.field)) return;
        const value = javaDecode(body.subarray(part.start, part.end), charset);
        if (value == null) unreadable ??= charset;
        else {
          const values = form.fields.get(part.field);
          if (values) values.push(value);
          else form.fields.set(part.field, [value]);
        }
      },
      inNames
    );
  } catch (failure) {
    if (!(failure instanceof UnreadableCharset)) throw failure;
    return { unreadable: failure.charset };
  }
  if (!('read' in verdict)) return verdict;
  if (refused) return { thrown: refused };
  unreadable = inNames.charset ?? unreadable;
  return unreadable === undefined ? { form } : { unreadable, form };
}

/**
 * CommonsMultipartFile.getOriginalFilename: the file name after its last
 * `/` or `\\`; or, for one holding a NUL, the InvalidFileNameException
 * DiskFileItem.getName throws first (Streams.checkFileName).
 */
export function originalFilename(fileName: string): string | JavaThrown {
  if (fileName.includes('\0'))
    return {
      exception: 'org.apache.commons.fileupload.InvalidFileNameException',
      message: `Invalid file name: ${fileName.replaceAll('\0', '\\0')}`,
    };
  return fileName.slice(Math.max(fileName.lastIndexOf('/'), fileName.lastIndexOf('\\')) + 1);
}

/** A media type parameter's value without its quotes, as MimeType unquotes it. */
function unquoted(value: string): string {
  return value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
    ? value.slice(1, -1)
    : value;
}
