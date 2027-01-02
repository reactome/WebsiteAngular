// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { foundCsv, notFoundCsv, pathwaysCsv } from './download-csv.ts';
import { checkImport, importedResult } from './import-result.ts';
import { DOWNLOAD_CASES, DOWNLOAD_RESOURCES, demoResult } from './java-probes/download-cases.ts';
import { decodeStored, encodeStored, type StoredResult } from './stored-result.ts';

/**
 * The CSV downloads, operations 34-36 (spec 040 T041a), against Java's own
 * files: each case (java-probes/download-cases.ts, and the replay's demo,
 * Java's own result.json of release 99) imported, saved and read back by
 * analysis-core `74e3ffe`'s classes, then written by analysis-service
 * `9b147e1`'s DownloadHelper, both compiled unchanged, on JDK 11 with UTF-8
 * the default charset (fixtures/download-jdk11.json,
 * java-probes/DownloadProbe.java). Here the same text is imported and kept
 * as this service keeps it, and each file compared byte for byte.
 */
interface Measured {
  case: string;
  messages: string[];
  [download: string]: unknown;
}
const MEASURED = (
  JSON.parse(readFileSync(join(__dirname, 'fixtures', 'download-jdk11.json'), 'utf8')) as {
    cases: Measured[];
  }
).cases;
const TEXTS: Record<string, string> = { ...DOWNLOAD_CASES, demo: demoResult() };

/** A case imported as the service keeps it, and read back. */
function stored(name: string): StoredResult {
  const checked = checkImport(TEXTS[name] ?? '', 99);
  if (!('result' in checked)) throw new Error(checked.messages.join('\n'));
  return decodeStored(encodeStored(importedResult(checked.result, 99, 'http://localhost')));
}

/** Every download of a stored result, as the fixture names them, in the bytes written. */
function downloads(result: StoredResult): Record<string, string> {
  const bytes = (lines: string[]) => Buffer.from(lines.join(''), 'utf8').toString('utf8');
  const out: Record<string, string> = { notfound: bytes(notFoundCsv(result)) };
  for (const resource of DOWNLOAD_RESOURCES) {
    out[`pathways/${resource}`] = bytes(pathwaysCsv(result, resource));
    out[`found/${resource}`] = bytes(foundCsv(result, resource));
  }
  return out;
}

const javaOf = ({ case: _, messages: __, ...files }: Measured) => files;

describe("the CSV downloads, as Java's DownloadHelper writes them", () => {
  it('holds a case for every one built, each taken by the import', () => {
    expect(MEASURED.map((c) => c.case).sort()).toEqual(Object.keys(TEXTS).sort());
    for (const c of MEASURED) expect([c.case, c.messages]).toEqual([c.case, []]);
  });

  it.each(Object.keys(TEXTS))('writes %s byte for byte', (name) => {
    const measured = MEASURED.find((c) => c.case === name);
    if (!measured) throw new Error(`no case ${name}`);
    expect(downloads(stored(name))).toEqual(javaOf(measured));
  });

  it('writes a lone surrogate `?` and quotes nothing but its four columns, as Java', () => {
    const [header, row] = pathwaysCsv(stored('text'), 'TOTAL');
    expect(header).toContain(',lone?,');
    expect(row).toMatch(/^R-HSA-400,"A "quoted", comma\nnewline\r\n/);
    expect(row).toContain(',96,06,Homo, "sapiens"\n?,"B"2;A,1;é?;C\n3","",');
    expect(notFoundCsv(stored('numbers'))).toEqual([
      'Not found,c1,c2,c3\n',
      'Z1,-0.0,1.0E-300,4.9E-324\n',
      'Z2,1.0E-5,1.0E7,1.7976931348623157E308\n',
    ]);
  });

  it("keeps Java's TOTAL row: the mapped entities only where an interactor was found", () => {
    const lines = pathwaysCsv(stored('interactors'), 'TOTAL');
    expect(lines[1]).toContain(',"P1;E1","P1;E1",I1;I1;I2,E1;P1,');
    expect(lines[2]).toContain(',"P1","",,,');
    // A resource's row lists every identifier found, and every interactor, whatever resource.
    expect(pathwaysCsv(stored('interactors'), 'UNIPROT')[1]).toContain(
      ',"P1;E1","P1",I1;I1;I2,E1;P1,'
    );
  });

  it('answers the header alone for a resource that is no main or auxiliary one', () => {
    const result = stored('plain');
    expect(pathwaysCsv(result, 'NCBI_GENE')).toHaveLength(1);
    expect(foundCsv(result, 'NCBI_GENE')).toEqual(['Submitted identifier,Found identifier\n']);
    expect(pathwaysCsv(result, ' TOTAL')).toHaveLength(1);
  });
});
