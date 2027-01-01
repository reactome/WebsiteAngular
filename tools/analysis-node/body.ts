/**
 * A POST's body as the Java AnalysisService reads it (spec 040 T031, T032a):
 * a text/plain body through Spring's StringHttpMessageConverter, an upload
 * through CommonsMultipartResolver (commons-fileupload 1.4), each read
 * through java-compat as content-node reads them. The bytes are what the
 * server read (`rawBody`, at most the upload limit), as sent: Tomcat does
 * not undo a Content-Encoding, so neither does this.
 *
 * - **Text** (spring-text.ts's plainText). Empty, it is Spring's 400 (a
 *   required body missing). Its charset is the last Content-Type parameter
 *   spelt exactly `charset`, else UTF-8 (Spring Boot forces the request's
 *   encoding), read by the JDK's decoder. A charset Java does not know is
 *   Spring's 415 when the mapping is matched (the server's consumesProblem);
 *   a multi-byte one whose bytes this cannot show it reads as Java does is
 *   node's own 415, as content-node's (documentation/declared-differences.md).
 * - **An upload** (multipart.ts's readForm): commons-fileupload's walk and
 *   Spring's fields, its refusals Spring's MultipartException in the
 *   service's 400. The controller asks for the first `file` part and the
 *   two flags' fields.
 *
 * A file is read as the JVM's default charset reads it (`IOUtils.toString`),
 * taken as UTF-8, once Tika (tika-sniff.ts) has called it text.
 */
import type { NextFunction, Request as ExpressRequest, Response } from 'express';
import { javaUtf8 } from '../java-compat/java-decoding.ts';
import {
  multipartFailureMessage,
  readForm as readMultipartForm,
} from '../java-compat/multipart.ts';
import { plainText, unreadableCharset } from '../java-compat/spring-text.ts';
import { sniffedType } from '../java-compat/tika-sniff.ts';
import { analysisError, springError, UPLOAD_LIMIT } from './answers.ts';
import type { Answer, Request } from './endpoint.ts';

/** A body past the upload limit: the server answers commons-fileupload's 413 for it. */
export class BodyTooLarge extends Error {
  constructor() {
    super(`a request body past ${UPLOAD_LIMIT} bytes`);
    this.name = 'BodyTooLarge';
  }
}

/**
 * Express middleware: the body's bytes as sent, whatever its type or
 * encoding, as `request.body`; past the upload limit, `BodyTooLarge`.
 */
export function rawBody(request: ExpressRequest, _response: Response, next: NextFunction) {
  const chunks: Buffer[] = [];
  let size = 0;
  let refused = false;
  request.on('data', (chunk: Buffer) => {
    if (refused) return;
    size += chunk.length;
    if (size > UPLOAD_LIMIT) {
      refused = true;
      next(new BodyTooLarge());
    } else chunks.push(chunk);
  });
  request.on('end', () => {
    if (refused) return;
    request.body = Buffer.concat(chunks);
    next();
  });
  request.on('error', (failure) => {
    if (!refused) next(failure);
  });
}

/** The bytes the server read, or none. */
function bytesOf(request: Request): Buffer {
  const body: unknown = request.body;
  return Buffer.isBuffer(body) ? body : Buffer.alloc(0);
}

/**
 * A text/plain body as `@RequestBody String` gets it, or Spring's 400 where
 * there is none. Its Content-Type was matched first (consumesProblem), so
 * Java knows its charset; node's own 415 where this cannot read it as Java
 * does.
 */
export function textBody(request: Request): string | Answer {
  const bytes = bytesOf(request);
  if (bytes.length === 0) return springError(request, 400);
  const header = request.get?.('content-type');
  return plainText(bytes, header) ?? analysisError(415, [unreadableCharset(header)]);
}

/**
 * An upload as the controller has it: its first `file` part (null if
 * none), with the name commons-fileupload gives it, and the fields asked
 * for; or, node's own, the charset of a field or
 * an encoded name this cannot read as Java does, with the file as far as
 * the walk found it (undefined where the boundary's encoded word stopped it).
 */
export type Form =
  | {
      readonly file: Buffer | null;
      readonly fileName: string;
      readonly fields: ReadonlyMap<string, readonly string[]>;
      readonly unreadable?: undefined;
    }
  | { readonly file: Buffer | null | undefined; readonly unreadable: string };

/** Each request's upload, read once: by the server before any check, then by the handler. */
const forms = new WeakMap<Request, Form | Answer>();

/**
 * An upload's parts, or the service's answer where the resolver refuses
 * the body: commons-fileupload's refusal is Spring's MultipartException,
 * the 400 HandlerExceptionResolverImpl writes; any other exception thrown
 * out of the resolver (a field's Content-Type MediaType refuses, a nested
 * part with no boundary) is its 500 in Java, here Spring's 400, a caller's
 * wrong input (documentation/declared-differences.md). The server reads it
 * first, before any route's checks, as DispatcherServlet resolves an upload
 * before it finds the handler, asking for the fields its endpoint names
 * (`fields`); the handler's call is given the same form.
 */
export function readForm(request: Request, fields: readonly string[]): Form | Answer {
  const known = forms.get(request);
  if (known) return known;
  const body = bytesOf(request);
  const read = readMultipartForm(body, request.get?.('content-type') ?? '', fields);
  const found = 'form' in read ? read.form : undefined;
  const file = found && (found.file ? body.subarray(found.file.start, found.file.end) : null);
  const form: Form | Answer =
    'failure' in read
      ? analysisError(400, [multipartFailureMessage(read.failure)])
      : 'thrown' in read
        ? springError(request, 400)
        : 'unreadable' in read
          ? { file, unreadable: read.unreadable }
          : { file: file ?? null, fileName: found?.file?.fileName ?? '', fields: read.form.fields };
  forms.set(request, form);
  return form;
}

/** Node's own 415 for a form it cannot read as Java does, as content-node words it. */
export const unreadableForm = (charset: string) =>
  analysisError(415, [`This service cannot read a form field in ${charset}`]);

/**
 * Whether an uploaded file is one getUserData takes: Tika 2.0.0's
 * DefaultDetector, with no file name, names a type containing `text/plain`
 * (AnalysisHelper.isAcceptedContentType; an empty file is
 * application/octet-stream). Otherwise Java's 415.
 */
export const acceptedFile = (file: Buffer) => sniffedType(file).includes('text/plain');

/** Whether a request is an upload Spring resolves: a POST whose Content-Type starts `multipart/`. */
export const isUpload = (request: Request) =>
  request.method === 'POST' &&
  (request.get?.('content-type') ?? '').toLowerCase().startsWith('multipart/');

/** A file read as `IOUtils.toString` reads it. */
export const fileText = (file: Buffer) => javaUtf8(file);
