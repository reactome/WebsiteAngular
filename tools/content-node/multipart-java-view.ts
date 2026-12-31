/**
 * Node's multipart reader (java-compat's multipart.ts) in the terms of
 * fixtures/MultipartProbe.java's batch mode, for record-multipart.ts and
 * multipart.spec.ts to hold against Java's.
 */
import { createHash } from 'node:crypto';
import { javaUtf8 } from '../java-compat/java-decoding.ts';
import { multipartFailureMessage, originalFilename, readForm } from '../java-compat/multipart.ts';

/** What the probe prints for one request (MultipartProbe's batch mode). */
export interface ProbeView {
  multipart: boolean;
  resolved: 'ok' | { class: string; message: string | null };
  name?: string | null;
  file?: null | {
    name: string | { class: string; message: string | null };
    size: number;
    sha256: string;
    /** The SHA-256 of the file's text as IOUtils.toString(stream, UTF_8) reads it, as UTF-16BE. */
    text: string;
  };
}

/**
 * Node's reading of a request in the probe's terms: readForm, the query's
 * `name` values after the form's (as the probe's request has them, split
 * on `&` and `=` and not decoded), and the file as CommonsMultipartFile
 * gives it. `unreadable` where node refuses a charset itself.
 */
export function nodeView(
  type: string,
  query: string | null,
  body: Buffer
): ProbeView | 'unreadable' {
  const multipart = type.toLowerCase().startsWith('multipart/');
  const read = readForm(body, type, ['name']);
  if ('unreadable' in read) return 'unreadable';
  if ('failure' in read)
    return {
      multipart,
      resolved: {
        class: 'org.springframework.web.multipart.MultipartException',
        message: multipartFailureMessage(read.failure),
      },
    };
  if ('thrown' in read)
    return { multipart, resolved: { class: read.thrown.exception, message: read.thrown.message } };
  const fromQuery = (query ?? '')
    .split('&')
    .filter(() => query !== null)
    .map((pair) =>
      pair.includes('=')
        ? [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)]
        : [pair, '']
    )
    .filter(([key]) => key === 'name')
    .map(([, value]) => value ?? '');
  const names = [...(read.form.fields.get('name') ?? []), ...fromQuery];
  const { file } = read.form;
  let fileView: ProbeView['file'] = null;
  if (file) {
    const bytes = body.subarray(file.start, file.end);
    const named = originalFilename(file.fileName);
    const original =
      typeof named === 'string' ? named : { class: named.exception, message: named.message };
    fileView = {
      name: original,
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      text: createHash('sha256')
        .update(Buffer.from(javaUtf8(bytes), 'utf16le').swap16())
        .digest('hex'),
    };
  }
  return {
    multipart,
    resolved: 'ok',
    name: names.length > 0 ? names.join(',') : null,
    file: fileView,
  };
}

/**
 * Whether node's reading is Java's: for a type that is not multipart, only
 * that (DispatcherServlet never asks the resolver to read it; the mapping's
 * 415 follows), else everything the probe prints.
 */
export function same(node: ProbeView | 'unreadable', java: ProbeView | undefined): boolean {
  if (node === 'unreadable' || java === undefined) return false;
  if (!java.multipart) return !node.multipart;
  return JSON.stringify(node) === JSON.stringify(java);
}
