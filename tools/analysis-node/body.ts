/**
 * A POST's body as the Java AnalysisService reads it (spec 040 T031): a
 * text/plain body through Spring's StringHttpMessageConverter, an upload
 * through CommonsMultipartResolver (commons-fileupload). The bytes are what
 * the server read (server.ts, at most the upload limit).
 *
 * - **Text.** Empty, it is Spring's 400 (a required body missing). Its
 *   charset is the Content-Type's, else UTF-8 (Spring Boot forces the
 *   request's encoding), read as the JDK reads it; a charset other than
 *   UTF-8, ISO-8859-1 or US-ASCII is refused 415, where Java reads every
 *   charset the JDK has (contracts/operations.md, Notes).
 * - **An upload.** The parts are found as commons-fileupload 1.4's
 *   MultipartStream finds them on a well-formed body: the boundary from the
 *   Content-Type, each `--boundary` then CRLF or LF, the part's headers up to
 *   CRLFCRLF (within 10,240 bytes), its content up to CRLF `--boundary`. A
 *   part is a file when its Content-Disposition (`form-data`) names a
 *   `filename`, a field otherwise. What fails as Java fails, with Spring's
 *   MultipartException message in the service's 400: no boundary, a boundary
 *   too long, headers or content not ended. The rest of content-node's
 *   faithful reading of malformed bodies (multipart.ts: `,` among the
 *   Content-Type's parameters, folded headers, RFC 2047 names, nested
 *   multipart/mixed parts) is not repeated here: tasks.md's T031 record.
 *
 * A file is read as the JVM's default charset reads it (`IOUtils.toString`),
 * taken as UTF-8.
 */
import { javaUtf8 } from '../java-compat/java-decoding.ts';
import { analysisError, springError } from './answers.ts';
import type { Answer, Request } from './endpoint.ts';
import { contentType } from './spring.ts';

/** The bytes the server read, or none. */
function bytesOf(request: Request): Buffer {
  const body: unknown = request.body;
  return Buffer.isBuffer(body) ? body : Buffer.alloc(0);
}

/** ISO-8859-1, a byte a character; US-ASCII, a byte past 127 the JDK's U+FFFD. */
const latin1 = (bytes: Buffer) => bytes.toString('latin1');
const ascii = (bytes: Buffer) => latin1(bytes).replace(/[\u0080-\u00ff]/g, '\ufffd');

/** The JDK's names of the charsets read here, in lower case, and how each is read. */
const CHARSETS: Record<string, (bytes: Buffer) => string> = {
  'utf-8': javaUtf8,
  utf8: javaUtf8,
  'iso-8859-1': latin1,
  iso8859_1: latin1,
  latin1,
  'us-ascii': ascii,
  ascii,
};

/** A text/plain body as `@RequestBody String` gets it, or Spring's answer where it gets none. */
export function textBody(request: Request): string | Answer {
  const bytes = bytesOf(request);
  if (bytes.length === 0) return springError(request, 400);
  const charset = contentType(request.get?.('content-type'))?.parameters.get('charset');
  const read = CHARSETS[(charset ?? 'utf-8').toLowerCase()];
  return read ? read(bytes) : springError(request, 415);
}

/** An upload's parts: its first file of each field, and its fields' values. */
export interface Form {
  readonly files: ReadonlyMap<string, Buffer>;
  readonly fields: ReadonlyMap<string, readonly string[]>;
}

const UPLOAD_EXCEPTION = 'org.apache.commons.fileupload.FileUploadException';
const COPY_EXCEPTION = 'org.apache.commons.fileupload.FileUploadBase$IOFileUploadException';
const INVALID_TYPE = 'org.apache.commons.fileupload.FileUploadBase$InvalidContentTypeException';
/** MultipartStream.HEADER_PART_SIZE_MAX, and its buffer, which a boundary and CRLF `--` must fit in. */
const PART_HEADERS_MAX = 10_240;
const BUFFER_SIZE = 4096;
const CRLF = Buffer.from('\r\n');
const HEADERS_END = Buffer.from('\r\n\r\n');

/** Spring's MultipartException for commons-fileupload's `exception`, as the service answers it: 400. */
const refused = (exception: string, message: string) =>
  analysisError(400, [
    `Failed to parse multipart servlet request; nested exception is ${exception}: ${message}`,
  ]);

/** A part's headers: each name's first value, names in lower case. */
function headers(text: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const line of text.split('\r\n')) {
    const at = line.indexOf(':');
    if (at < 0) continue;
    const name = line.slice(0, at).trim().toLowerCase();
    if (!found.has(name)) found.set(name, line.slice(at + 1).trim());
  }
  return found;
}

/** A form-data Content-Disposition's parameter (`name`, `filename`), one pair of quotes removed, or null. */
function disposition(header: string | undefined, parameter: string): string | null {
  if (!header?.toLowerCase().startsWith('form-data')) return null;
  for (const part of header.split(';').slice(1)) {
    const at = part.indexOf('=');
    const name = (at < 0 ? part : part.slice(0, at)).trim().toLowerCase();
    if (name !== parameter) continue;
    const value = at < 0 ? '' : part.slice(at + 1).trim();
    return /^".*"$/.test(value) && value.length > 1 ? value.slice(1, -1) : value;
  }
  return null;
}

/**
 * An upload's parts, or the service's answer where commons-fileupload
 * refuses the body (the 400 HandlerExceptionResolverImpl writes for Spring's
 * MultipartException). The server reads it first, before any route's checks,
 * as DispatcherServlet resolves an upload before it finds the handler.
 */
export function readForm(request: Request): Form | Answer {
  const body = bytesOf(request);
  const boundary = contentType(request.get?.('content-type'))?.parameters.get('boundary');
  if (!boundary)
    return refused(
      UPLOAD_EXCEPTION,
      'the request was rejected because no multipart boundary was found'
    );
  const dashes = Buffer.from(`--${boundary}`, 'latin1');
  if (dashes.length + 3 > BUFFER_SIZE)
    return refused(INVALID_TYPE, 'The boundary specified in the Content-type header is too long');
  const delimiter = Buffer.concat([CRLF, dashes]);
  const files = new Map<string, Buffer>();
  const fields = new Map<string, string[]>();
  for (let head = 0; ;) {
    const found = body.indexOf(dashes, head);
    if (found === -1) break;
    const at = found + dashes.length;
    if (body[at] === 0x0a) head = at + 1;
    else if (body[at] === 0x0d && body[at + 1] === 0x0a) head = at + 2;
    else break;
    const end = body.indexOf(HEADERS_END, head);
    if (end === -1 || end + 4 - head > PART_HEADERS_MAX)
      return refused(
        UPLOAD_EXCEPTION,
        body.length - head > PART_HEADERS_MAX
          ? `Header section has more than ${PART_HEADERS_MAX} bytes (maybe it is not properly terminated)`
          : 'Stream ended unexpectedly'
      );
    const read = headers(javaUtf8(body.subarray(head, end)));
    head = end + 4;
    const field = disposition(read.get('content-disposition'), 'name');
    const close = body.indexOf(delimiter, head);
    if (close === -1)
      return field === null
        ? refused(UPLOAD_EXCEPTION, 'Stream ended unexpectedly')
        : refused(
            COPY_EXCEPTION,
            'Processing of multipart/form-data request failed. Stream ended unexpectedly'
          );
    const content = body.subarray(head, close);
    if (field !== null) {
      if (disposition(read.get('content-disposition'), 'filename') !== null) {
        if (!files.has(field)) files.set(field, content);
      } else fields.set(field, [...(fields.get(field) ?? []), javaUtf8(content)]);
    }
    head = close;
  }
  return { files, fields };
}

/** Whether a request is an upload Spring resolves: a POST whose Content-Type starts `multipart/`. */
export const isUpload = (request: Request) =>
  request.method === 'POST' &&
  (request.get?.('content-type') ?? '').toLowerCase().startsWith('multipart/');

/** A file read as `IOUtils.toString` reads it. */
export const fileText = (file: Buffer) => javaUtf8(file);
