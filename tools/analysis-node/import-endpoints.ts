/**
 * The import operation posting its result as text (spec 040 T039b,
 * contracts/operations.md 17): ImporterController.getPostText and
 * `AnalysisHelper.getAnalysisStoredResult(String, request)`
 * (analysis-service `9b147e1`) -- the result JSON, as `/download/{token}/
 * result.json` gives it or ReactomeGSA writes it, kept under a token of its
 * own, which every token operation reads; and the upload (18, T039c):
 * ImporterController.getPostFile, the form's `file` part read as
 * `getAnalysisStoredResult(MultipartFile, request)` reads it
 * (import-file.ts), then as 17's text; and by address (19, T040):
 * ImporterController.getPostURL, the content fetched (address-body.ts) and
 * read as the upload's file is.
 *
 * In the order Java runs:
 *
 * 1. the body as `@RequestBody String` gets it: of the types the mapping
 *    consumes (`text/plain`, `application/json`, `application/gzip`,
 *    `application/zip`, Spring's 415 for another), in its charset, else
 *    UTF-8; empty, Spring's 400. A gzip or zip body is read as text too, so
 *    it is no JSON: the 400 below;
 * 2. InputUtils' Jackson (import-json.ts): what it refuses, the 400 of a
 *    DataFormatException, this service's message in place of Jackson's;
 * 3. `ExternalAnalysisResultCheck.isValid` against the data's release: its
 *    messages, the 400 (import-result.ts);
 * 4. a token, Tokenizer's for the text's MD5 (results.ts's importKey): the
 *    same text again is answered with its held result's token, as Java's
 *    repeat gets its token back (Java writes the result again, the server it
 *    names the later request's);
 * 5. `new AnalysisStoredResult(token, result)`, kept; the answer its
 *    `AnalysisSummary`.
 *
 * For the upload, step 1 is the form's `file` part: none, Spring's 400
 * (MissingServletRequestPartException); empty, or a file Java would not
 * read (import-file.ts), its 415 (UnsupportedMediaTypeException); one that
 * inflates past import-file.ts's bound, or holds more gzip members than
 * its bound, node's own 413.
 *
 * Where Java throws its NullPointerException (steps 3 and 5) this is the
 * caller's 400 (documentation/declared-differences.md).
 */
import { analysisError, jsonAnswer, springError, UPLOAD_LIMIT } from './answers.ts';
import { addressBody } from './address-body.ts';
import { readForm, textBody, unreadableForm } from './body.ts';
import type { Answer, Endpoint, Request, Service } from './endpoint.ts';
import { held } from './held.ts';
import { GZIP_MEMBERS, readImportFile } from './import-file.ts';
import { NotImportable } from './import-json.ts';
import { checkImport, importedResult } from './import-result.ts';
import { summaryJson } from './result-summary.ts';
import { importKey } from './results.ts';
import { serverName } from './spring.ts';

/** `getAnalysisStoredResult(json, request)`: the import checked, kept under its token, and its summary. */
async function imported(
  request: Request,
  { data, analyses }: Service,
  json: string
): Promise<Answer> {
  const release = data.header.release;
  try {
    const checked = checkImport(json, release);
    if ('messages' in checked) return analysisError(400, checked.messages);
    if (!analyses) return analysisError(503, ['the analyses are not started']);
    const { token, stored } = await held(analyses, release, importKey(json), () =>
      Promise.resolve(importedResult(checked.result, release, serverName(request)))
    );
    return jsonAnswer(summaryJson(token, stored.summary));
  } catch (failure) {
    if (failure instanceof NotImportable) return analysisError(400, [failure.message]);
    throw failure;
  }
}

/** Operation 17: the result posted as the body. */
async function getPostText(request: Request, service: Service): Promise<Answer> {
  const json = textBody(request);
  return typeof json === 'string' ? imported(request, service, json) : json;
}

/** Operation 18: the result uploaded, the form's `file` part. */
async function getPostFile(request: Request, service: Service): Promise<Answer> {
  const form = readForm(request, []);
  if ('status' in form) return form;
  if (form.file === null) return springError(request, 400);
  if (form.unreadable !== undefined) return unreadableForm(form.unreadable);
  // MultipartFile.isEmpty: Java's 415 before it reads anything (the reading would refuse it too).
  if (form.file.length === 0) return analysisError(415, []);
  return importedFile(request, service, form.file);
}

/** Operation 19: the result at a posted address, fetched, then read as 18's file. */
async function getPostURL(request: Request, service: Service): Promise<Answer> {
  const address = textBody(request);
  if (typeof address !== 'string') return address;
  const body = await addressBody(request, address);
  return Buffer.isBuffer(body) ? importedFile(request, service, body) : body;
}

/** `getAnalysisStoredResult(InputStream, request)`: a file read (import-file.ts), then as 17's text. */
async function importedFile(request: Request, service: Service, file: Buffer): Promise<Answer> {
  // What a compressed file inflates to is bounded at the upload limit (declared).
  const read = readImportFile(file, UPLOAD_LIMIT);
  if ('text' in read) return imported(request, service, read.text);
  switch (read.refused) {
    case 'unsupported':
      return analysisError(415, []);
    case 'too-large':
      return analysisError(413, [
        `The file inflates past ${Math.floor(UPLOAD_LIMIT / 1024 / 1024)} MB, the most this service reads`,
      ]);
    case 'too-many-members':
      return analysisError(413, [
        `The file holds more than ${String(GZIP_MEMBERS)} gzip members, the most this service reads`,
      ]);
  }
}

export const importEndpoints: Endpoint[] = [
  {
    path: '/AnalysisService/import/',
    method: 'post',
    consumes: [
      ['text', 'plain'],
      ['application', 'json'],
      ['application', 'gzip'],
      ['application', 'zip'],
    ],
    produces: ['application', 'json'],
    handler: getPostText,
  },
  {
    path: '/AnalysisService/import/form',
    method: 'post',
    consumes: [['multipart', 'form-data']],
    produces: ['application', 'json'],
    handler: getPostFile,
  },
  {
    path: '/AnalysisService/import/url',
    method: 'post',
    consumes: [['text', 'plain']],
    produces: ['application', 'json'],
    handler: getPostURL,
  },
];
