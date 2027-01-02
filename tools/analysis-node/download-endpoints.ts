/**
 * The downloads (spec 040 T041a and T041b, contracts/operations.md 34-38): what
 * the AnalysisService's DownloadController (analysis-service `9b147e1`)
 * answers from a result kept in the results folder, written by
 * download-csv.ts.
 *
 * In the order Spring and the controller run: the Accept (Spring's 406 for
 * one that takes no `text/csv`, server.ts); the token (`getFromToken`: one
 * that cannot be decoded 400, one not held 410 within its 7 days, else 404,
 * each in Java's envelope with no message; a held file the service can no
 * longer read answered as a token not held, as the token reads do); a
 * `resource` that names none, 400 (FR-024, as the token reads; Java writes
 * the header alone); then the file.
 *
 * The answer is Java's `FileSystemResource` as Spring writes it:
 * `text/csv;charset=UTF-8` (the forced encoding), `Accept-Ranges: bytes`,
 * its length, no `Content-Disposition`. A `Range` is not answered in part
 * (Java's 206) but whole (declared). The `{filename}` names nothing here:
 * Java names its temporary file with it, so a name too long for the file
 * system is its 500 (declared). The lines are written one by one, never
 * joined, so a large download is held once (endpoint.ts, `parts`).
 *
 * The result files (T041b, 37 and 38), written by result-json.ts:
 *
 * - 37, `result.json`: `importableOnly` as Spring binds it (one it cannot
 *   convert, its 400), the token, then a flag that trims to nothing, which
 *   Java unboxes (its 500), Spring's 400 (declared, as the token reads);
 *   the JSON as Spring's converter writes it, `application/json`, in parts
 *   made as they are taken, chunked with no length, as Java writes JSON
 *   (recorded on beta).
 * - Both: a result whose file would write more than RESULT_FILE_LIMIT main
 *   identifiers of interactions, 422 (declared; Java writes it).
 * - 38, `result.json.gz`: Spring's 406 for an Accept that takes neither
 *   `application/x-gzip` nor `application/gzip`; then, as the controller
 *   sets them before it reads the token, `Content-Disposition: attachment;
 *   filename="result.json.gz"` on every answer, the token's refusals too
 *   (read from the source); the file, `application/x-gzip;charset=UTF-8`
 *   whatever the Accept (the type the controller set), `Accept-Ranges`,
 *   its length, no `Content-Encoding` (as recorded from Java on beta). The
 *   text is compressed as it is written, in zlib's thread pool. Its header
 *   is Java's `GZIPOutputStream`'s, byte for byte (no time, no name, XFL 0,
 *   the OS byte 0, where zlib writes 3); the compressed stream is Node's
 *   zlib's, not Java's (declared): it decompresses to Java's text.
 */
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { analysisError, springError } from './answers.ts';
import { foundCsv, notFoundCsv, pathwaysCsv } from './download-csv.ts';
import type { Answer, Endpoint, Request, Service } from './endpoint.ts';
import { readForToken } from './held.ts';
import {
  interactionsWritten,
  RESULT_FILE_LIMIT,
  resultJson,
  resultJsonText,
} from './result-json.ts';
import { namesResource } from './result-summary.ts';
import { tokenName, TokenRefused } from './results.ts';
import { booleanWithDefault, parameterValues, pathVariable } from './spring.ts';
import type { StoredResult } from './stored-result.ts';
import { tokenFor } from '../java-compat/analysis-token.ts';

const DOWNLOAD = '/AnalysisService/download/{token}';

/**
 * The result the path's token names (`getFromToken`), with its token as
 * minted (the summary's, whatever spelling asked for it); or the answer
 * refusing it: 503 without the analyses, the token's 400, 404 or 410.
 */
async function heldResult(
  path: string,
  request: Request,
  { analyses }: Service
): Promise<{ stored: StoredResult; token: string } | Answer> {
  if (!analyses) return analysisError(503, ['the analyses are not started']);
  const token = pathVariable(path, request, 'token');
  try {
    return {
      stored: await readForToken(analyses.results, token),
      token: tokenFor(tokenName(token)),
    };
  } catch (failure) {
    if (failure instanceof TokenRefused) return analysisError(failure.status, []);
    throw failure;
  }
}

/**
 * A download at `DOWNLOAD + suffix`: the held result (`getFromToken`), the
 * path's `resource` where it has one, then the file's lines.
 */
function download(
  suffix: string,
  lines: (stored: StoredResult, resource: string) => string[]
): Endpoint {
  const path = DOWNLOAD + suffix;
  const hasResource = path.includes('{resource}');
  const handler = async (request: Request, service: Service): Promise<Answer> => {
    const held = await heldResult(path, request, service);
    if ('status' in held) return held;
    const resource = hasResource ? pathVariable(path, request, 'resource') : '';
    if (hasResource && !namesResource(service.data, resource))
      return analysisError(400, [`'${resource}' is not a resource`]);
    return {
      status: 200,
      type: 'text/csv;charset=UTF-8',
      headers: { 'Accept-Ranges': 'bytes' },
      parts: lines(held.stored, resource),
    };
  };
  return { path, produces: ['text', 'csv'], handler };
}

/**
 * A result whose file would write more than RESULT_FILE_LIMIT main
 * identifiers of interactions (a few hundred KB imported can ask for GBs:
 * result-json.ts), refused with 422 before a byte of it is written, where
 * Java writes it (declared).
 */
function refusedAsTooLarge(stored: StoredResult): Answer | undefined {
  const written = interactionsWritten(stored);
  if (written <= RESULT_FILE_LIMIT) return undefined;
  return analysisError(422, [
    `The result is too large to write as one file: its interactions name ${String(written)} main identifiers, past ${String(RESULT_FILE_LIMIT)}`,
  ]);
}

/** 37: DownloadController.downloadResultJSON. */
const RESULT_JSON = `${DOWNLOAD}/result.json`;
async function resultJsonAnswer(request: Request, service: Service): Promise<Answer> {
  const importableOnly = booleanWithDefault(parameterValues(request)('importableOnly'));
  if (importableOnly === undefined) return springError(request, 400);
  const held = await heldResult(RESULT_JSON, request, service);
  if ('status' in held) return held;
  if (importableOnly === null) return springError(request, 400);
  const tooLarge = refusedAsTooLarge(held.stored);
  if (tooLarge) return tooLarge;
  const release = service.data.header.release;
  return {
    status: 200,
    type: 'application/json;charset=UTF-8',
    parts: resultJson(held.token, release, held.stored, importableOnly),
  };
}

/** 38: DownloadController.downloadResultGZIP. */
const RESULT_GZIP = `${DOWNLOAD}/result.json.gz`;
const ATTACHMENT = { 'Content-Disposition': 'attachment; filename="result.json.gz"' };
async function resultGzipAnswer(request: Request, service: Service): Promise<Answer> {
  const held = await heldResult(RESULT_GZIP, request, service);
  if ('status' in held) return { ...held, headers: { ...held.headers, ...ATTACHMENT } };
  const tooLarge = refusedAsTooLarge(held.stored);
  if (tooLarge) return { ...tooLarge, headers: ATTACHMENT };
  const text = resultJsonText(held.token, service.data.header.release, held.stored);
  return {
    status: 200,
    type: 'application/x-gzip;charset=UTF-8',
    headers: { ...ATTACHMENT, 'Accept-Ranges': 'bytes' },
    bytes: await gzipped(text),
  };
}

/**
 * Text in parts compressed as GZIPOutputStream writes it, its header's OS
 * byte 0 (zlib's is 3): each part made as zlib, in its thread pool, takes the
 * one before, so only the compressed file is held whole (its length is
 * written first, as Java's file has one).
 */
export async function gzipped(parts: Iterable<string>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  await pipeline(Readable.from(parts), createGzip(), async (compressed: AsyncIterable<Buffer>) => {
    for await (const chunk of compressed) chunks.push(chunk);
  });
  const bytes = Buffer.concat(chunks);
  bytes[9] = 0;
  return bytes;
}

export const downloadEndpoints: Endpoint[] = [
  // 34: DownloadController.downloadResultCSV.
  download('/pathways/{resource}/{filename}.csv', pathwaysCsv),
  // 35: DownloadController.downloadMappingResult.
  download('/entities/found/{resource}/{filename}.csv', foundCsv),
  // 36: DownloadController.downloadNotFound.
  download('/entities/notfound/{filename}.csv', notFoundCsv),
  { path: RESULT_JSON, produces: ['application', 'json'], handler: resultJsonAnswer },
  {
    path: RESULT_GZIP,
    produces: ['application', 'x-gzip'],
    alsoProduces: [['application', 'gzip']],
    handler: resultGzipAnswer,
  },
];
