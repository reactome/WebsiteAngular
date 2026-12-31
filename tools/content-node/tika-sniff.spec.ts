// @vitest-environment node
//
// An upload's type, sniffed as the Java ContentService sniffs it (spec 033
// T023): Tika 2.0.0's own verdicts on fixtures/tika-cases.jsonl.gz, written by
// fixtures/TikaProbe.java (`verdicts`) on JDK 11 with the deployed service's
// libraries, through the detector the service builds and asks.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { acceptedUpload, hasXmlRoot, sniffedType } from '../java-compat/tika-sniff.ts';

interface Case {
  label: string;
  java: string;
  bytes: string;
}
const cases = gunzipSync(readFileSync(new URL('fixtures/tika-cases.jsonl.gz', import.meta.url)))
  .toString('utf8')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line) as Case);

const accepted = (type: string) => type.includes('text/plain') || type.includes('text/csv');

/**
 * Node's type against Java's: the same, but that where Java has gone on to
 * name an XML document by its root (image/svg+xml, application/xhtml+xml)
 * node names it application/xml or text/html -- refused either way.
 */
function agrees(node: string, java: string): boolean {
  if (node === java) return true;
  return (node === 'application/xml' || node === 'text/html') && !accepted(java);
}

describe("Tika's verdicts (TikaProbe, on the deployed tika-core)", () => {
  it('cover every kind of verdict the uploads meet', () => {
    expect(cases.length).toBeGreaterThan(7000);
    const java = new Set(cases.map((c) => c.java));
    for (const type of ['text/plain', 'application/octet-stream', 'application/xml', 'text/html'])
      expect(java).toContain(type);
    // A magic of each kind: a regular expression, ignoring case, a range of offsets, a mask.
    for (const label of [
      'regex graphviz',
      'regex rfc822',
      'regex tga',
      'regex dbf',
      'xml ',
      'utf8',
    ])
      expect(cases.some((c) => c.label.startsWith(label))).toBe(true);
    // Every corpus file of T019 is among them, and taken.
    const corpus = cases.filter((c) => c.label.startsWith('corpus '));
    expect(corpus.length).toBeGreaterThan(50);
    expect(corpus.every((c) => accepted(c.java))).toBe(true);
  });

  it('are node’s, case by case', () => {
    const differ = cases
      .map((c) => ({
        label: c.label,
        java: c.java,
        node: sniffedType(Buffer.from(c.bytes, 'base64')),
      }))
      .filter((c) => !agrees(c.node, c.java));
    expect(differ.slice(0, 20)).toEqual([]);
  });

  it('take and refuse as Java does, case by case', () => {
    const differ = cases.filter(
      (c) => acceptedUpload(Buffer.from(c.bytes, 'base64')) !== accepted(c.java)
    );
    expect(differ.map((c) => `${c.label}: ${c.java}`).slice(0, 20)).toEqual([]);
  });
});

describe('the rules that decide most uploads', () => {
  const sniff = (text: string | Buffer) =>
    sniffedType(Buffer.isBuffer(text) ? text : Buffer.from(text, 'latin1'));

  it('takes a tuple file, and refuses an empty one and a binary one', () => {
    expect(sniff('#ID_A\tID_B\nP04637\tQ14204\n')).toBe('text/plain');
    expect(sniff('')).toBe('application/octet-stream');
    expect(sniff('\u0089PNG\r\n\u001a\n')).toBe('image/png');
  });

  it('refuses text with 2% control characters, and takes it below', () => {
    const text = (controls: number) => `${'\u0001'.repeat(controls)}${'a'.repeat(100 - controls)}`;
    expect(sniff(text(1))).toBe('text/plain');
    expect(sniff(text(2))).toBe('application/octet-stream');
  });

  it('reads only the first 64 KiB', () => {
    const text = Buffer.from('P04637\tQ14204\n'.repeat(5000));
    expect(sniff(Buffer.concat([text.subarray(0, 65_536), Buffer.alloc(100, 1)]))).toBe(
      'text/plain'
    );
    // 1,536 control bytes of the 65,536 read: over 2%.
    expect(sniff(Buffer.concat([text.subarray(0, 64_000), Buffer.alloc(3000, 1)]))).toBe(
      'application/octet-stream'
    );
  });

  it('takes UTF-8 by its lead and continuation bytes, three either way', () => {
    const text = Buffer.from('protéine\t受体\n'.repeat(3));
    expect(sniff(text)).toBe('text/plain');
    expect(sniff(Buffer.concat([text, Buffer.alloc(4, 0x80)]))).toBe('application/octet-stream');
  });

  it('takes XML whose root cannot be reached as text, and refuses XML with one', () => {
    expect(sniff('<?xml version="1.0"?>\nP04637\tQ14204\n')).toBe('text/plain');
    expect(sniff('<?xml version="1.0"?><interactors/>')).toBe('application/xml');
    expect(hasXmlRoot(Buffer.from('<!-- c --><p:a xmlns:p="u" x="&amp;"/>'))).toBe(true);
    expect(hasXmlRoot(Buffer.from('<!-- c --><p:a x="1"/>'))).toBe(false);
  });

  it('reads a regular expression over ISO-8859-1, its `\\b` Java’s', () => {
    expect(sniff('graph G {')).toBe('text/vnd.graphviz');
    // A letter of ISO-8859-1 after "graph" is a word character to Java.
    expect(sniff('graphé')).toBe('text/plain');
  });
});
