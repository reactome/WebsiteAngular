/**
 * The CSV downloads (spec 040 T041a, contracts/operations.md 34-36): what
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
 */
import { analysisError } from './answers.ts';
import { foundCsv, notFoundCsv, pathwaysCsv } from './download-csv.ts';
import type { Answer, Endpoint, Request, Service } from './endpoint.ts';
import { readStored } from './held.ts';
import { namesResource } from './result-summary.ts';
import { TokenRefused } from './results.ts';
import { pathVariable } from './spring.ts';
import type { StoredResult } from './stored-result.ts';

const DOWNLOAD = '/AnalysisService/download/{token}';

/**
 * A download at `DOWNLOAD + suffix`: the held result (`getFromToken`), the
 * path's `resource` where it has one, then the file's lines.
 */
function download(
  suffix: string,
  lines: (stored: StoredResult, variable: (name: string) => string) => string[]
): Endpoint {
  const path = DOWNLOAD + suffix;
  const handler = async (request: Request, { analyses, data }: Service): Promise<Answer> => {
    if (!analyses) return analysisError(503, ['the analyses are not started']);
    const variable = (name: string) => pathVariable(path, request, name);
    const token = variable('token');
    let stored: StoredResult | undefined;
    try {
      stored = await readStored(analyses.results, token);
      // Discarded (held.ts): read again, the store refuses it as a token not held.
      if (!stored) await analyses.results.read(token);
    } catch (failure) {
      if (failure instanceof TokenRefused) return analysisError(failure.status, []);
      throw failure;
    }
    if (!stored) throw new Error('a discarded result was read back');
    if (path.includes('{resource}')) {
      const resource = variable('resource');
      if (!namesResource(data, resource))
        return analysisError(400, [`'${resource}' is not a resource`]);
    }
    return {
      status: 200,
      type: 'text/csv;charset=UTF-8',
      headers: { 'Accept-Ranges': 'bytes' },
      parts: lines(stored, variable),
    };
  };
  return { path, produces: ['text', 'csv'], handler };
}

export const downloadEndpoints: Endpoint[] = [
  // 34: DownloadController.downloadResultCSV.
  download('/pathways/{resource}/{filename}.csv', (stored, variable) =>
    pathwaysCsv(stored, variable('resource'))
  ),
  // 35: DownloadController.downloadMappingResult.
  download('/entities/found/{resource}/{filename}.csv', (stored, variable) =>
    foundCsv(stored, variable('resource'))
  ),
  // 36: DownloadController.downloadNotFound.
  download('/entities/notfound/{filename}.csv', (stored) => notFoundCsv(stored)),
];
