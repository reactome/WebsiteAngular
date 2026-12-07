// @vitest-environment node
/**
 * The e2e recordings name placeholder people only (people.ts). The recorder
 * puts the placeholders in (scrub-people.ts, after every `npm run
 * e2e:record`); this refuses a recording that has a real name all the same,
 * whichever way it got there. It names the file and the JSON path, never the
 * value.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isObject, parseJson, realPeopleInText, scrubText, type Json } from './people.ts';
import { scrubRecordings } from './scrub-people.ts';

const HAR_DIR = path.join(import.meta.dirname, '..', '..', 'e2e', 'har');

/** The value at a path of keys and indices, or undefined. */
function at(value: Json | undefined, ...keys: (string | number)[]): Json | undefined {
  let here = value;
  for (const key of keys) {
    if (typeof key === 'number') here = Array.isArray(here) ? here[key] : undefined;
    else here = isObject(here) ? here[key] : undefined;
  }
  return here;
}

const readJson = (file: string): Json | undefined => parseJson(readFileSync(file, 'utf8'));
const asText = (value: Json | undefined): string => (typeof value === 'string' ? value : '');

/** Every recorded body in `dir`: kept beside a HAR, inline, or a probe's. */
function bodies(dir: string): { where: string; text: string }[] {
  const found: { where: string; text: string }[] = [];
  const decode = (text: string, encoding: string) =>
    encoding === 'base64' ? Buffer.from(text, 'base64').toString('utf8') : text;
  for (const name of readdirSync(dir).sort()) {
    const file = path.join(dir, name);
    if (name.endsWith('.har')) {
      const entries = at(readJson(file), 'log', 'entries');
      (Array.isArray(entries) ? entries : []).forEach((entry, i) => {
        const text = asText(at(entry, 'response', 'content', 'text'));
        const encoding = asText(at(entry, 'response', 'content', 'encoding'));
        if (text) found.push({ where: `${name} entry ${i}`, text: decode(text, encoding) });
      });
    } else if (name.endsWith('.api.json')) {
      const probes = readJson(file);
      for (const [asked, probe] of Object.entries(isObject(probes) ? probes : {})) {
        const text = decode(asText(at(probe, 'body')), asText(at(probe, 'encoding')));
        found.push({ where: `${name} ${asked}`, text });
      }
    } else {
      // Any body: one that is not JSON names nobody here.
      found.push({ where: name, text: readFileSync(file, 'utf8') });
    }
  }
  return found;
}

const realPeopleIn = (dir: string): string[] =>
  bodies(dir).flatMap(({ where, text }) => realPeopleInText(text).map((at) => `${where} ${at}`));

describe('the e2e recordings', () => {
  it('name placeholder people only', () => {
    const found = realPeopleIn(HAR_DIR);
    expect(
      found.slice(0, 20),
      `${found.length} name fields are not placeholders. Run node tools/har-check/scrub-people.ts`
    ).toEqual([]);
  });
});

/** Made up for these tests, as a real answer is shaped. */
const answer = {
  dbId: 1,
  displayName: 'An event',
  schemaClass: 'Pathway',
  created: {
    '@id': '1',
    dbId: 10,
    displayName: 'Madeup, A, 2001-02-03',
    dateTime: '2001-02-03 00:00:00.0',
    author: [
      {
        '@id': '2',
        dbId: 20,
        displayName: 'Madeup, A',
        firstname: 'Alma',
        initial: 'A',
        surname: 'Madeup',
        orcidId: '0000-0002-1825-0097',
        project: 'A made-up project',
        eMailAddress: 'alma@example.invalid',
        className: 'Person',
        schemaClass: 'Person',
      },
    ],
    className: 'InstanceEdit',
    schemaClass: 'InstanceEdit',
  },
  reviewed: [
    {
      '@id': '3',
      dbId: 11,
      displayName: 'Madeup, A, Otherone, B, 2002-03-04 05:06:07',
      author: [{ '@ref': '2' }, { dbId: 21, displayName: 'Otherone, B', schemaClass: 'Person' }],
      className: 'InstanceEdit',
      schemaClass: 'InstanceEdit',
    },
  ],
  literatureReference: [
    {
      dbId: 30,
      displayName: 'A title',
      author: [{ dbId: 22, displayName: 'Third, C', surname: 'Third', schemaClass: 'Person' }],
      schemaClass: 'LiteratureReference',
    },
  ],
};

describe('placeholder people', () => {
  const scrubbed = parseJson(scrubText(JSON.stringify(answer)));

  it('are found where an answer has real ones, by path', () => {
    expect(realPeopleInText(JSON.stringify(answer))).toEqual([
      '$.created.displayName',
      '$.created.author[0].displayName',
      '$.created.author[0].firstname',
      '$.created.author[0].initial',
      '$.created.author[0].surname',
      '$.created.author[0].orcidId',
      '$.created.author[0].project',
      '$.created.author[0].eMailAddress',
      '$.reviewed[0].displayName',
      '$.reviewed[0].author[1].displayName',
      '$.literatureReference[0].author[0].displayName',
      '$.literatureReference[0].author[0].surname',
    ]);
  });

  it('replace every person, by dbId, keeping ids and shape', () => {
    expect(realPeopleInText(JSON.stringify(scrubbed))).toEqual([]);
    expect(at(scrubbed, 'created', 'author', 0)).toEqual({
      '@id': '2',
      dbId: 20,
      displayName: 'Person 20, P',
      firstname: 'Placeholder',
      initial: 'P',
      surname: 'Person 20',
      orcidId: '0000-0000-0000-0000',
      project: 'Placeholder project',
      className: 'Person',
      schemaClass: 'Person',
    });
    expect(at(scrubbed, 'literatureReference', 0, 'author', 0, 'surname')).toBe('Person 22');
  });

  it("rebuild an edit's name from its authors, by reference too, keeping the date", () => {
    expect(at(scrubbed, 'created', 'displayName')).toBe('Person 20, P, 2001-02-03');
    expect(at(scrubbed, 'reviewed', 0, 'displayName')).toBe(
      'Person 20, P, Person 21, P, 2002-03-04 05:06:07'
    );
  });

  it('leave everything else alone, and text with nobody in it byte for byte', () => {
    expect(at(scrubbed, 'displayName')).toBe('An event');
    expect(at(scrubbed, 'literatureReference', 0, 'displayName')).toBe('A title');
    const nobody = '{ "dbId": 1,  "displayName": "Madeup, A" }';
    expect(scrubText(nobody)).toBe(nobody);
    expect(scrubText('not json')).toBe('not json');
    expect(scrubText(JSON.stringify(scrubbed))).toBe(JSON.stringify(scrubbed));
  });

  it("replace the contents pages' classless contributors, a Book's authors and an icon's people", () => {
    const toc = [
      {
        stId: 'R-HSA-1',
        authors: [{ dbId: 40, displayName: 'Madeup, A', surname: 'Madeup', firstname: 'Alma' }],
        reviewers: [{ dbId: 41, displayName: 'Otherone, B', surname: 'Otherone', orcidId: 'x' }],
      },
      { person: { dbId: 40, displayName: 'Madeup, A', surname: 'Madeup' }, authoredPathways: 1 },
    ];
    expect(realPeopleInText(JSON.stringify(toc))).toHaveLength(8);
    const people = parseJson(scrubText(JSON.stringify(toc)));
    expect(realPeopleInText(JSON.stringify(people))).toEqual([]);
    expect(at(people, 0, 'authors', 0)).toEqual({
      dbId: 40,
      displayName: 'Person 40, P',
      surname: 'Person 40',
      firstname: 'Placeholder',
    });

    const book = {
      dbId: 50,
      displayName: '2001  Madeup A: Madeupish Things, Otherone, B',
      author: [{ dbId: 20, surname: 'Madeup', schemaClass: 'Person' }, 21],
      schemaClass: 'Book',
      inner: { dbId: 21, surname: 'Otherone', schemaClass: 'Person' },
    };
    expect(at(parseJson(scrubText(JSON.stringify(book))), 'displayName')).toBe(
      '2001  Person 20 A: Madeupish Things, Person 21, B'
    );

    const icon = {
      exactType: 'Icon',
      iconName: 'A cell',
      iconCuratorName: 'Alma Madeup',
      iconCuratorOrcidId: '0000-0002-1825-0097',
      iconDesignerName: 'Bo Otherone',
      iconDesignerUrl: 'https://madeup.example',
    };
    expect(realPeopleInText(JSON.stringify(icon))).toEqual([
      '$.iconCuratorName',
      '$.iconCuratorOrcidId',
      '$.iconDesignerName',
      '$.iconDesignerUrl',
    ]);
    expect(parseJson(scrubText(JSON.stringify(icon)))).toEqual({
      exactType: 'Icon',
      iconName: 'A cell',
      iconCuratorName: 'Placeholder Curator',
      iconCuratorOrcidId: '0000-0000-0000-0000',
      iconDesignerName: 'Placeholder Designer',
      iconDesignerUrl: 'https://example.org/',
    });
  });

  it('refuse a Person field they do not know', () => {
    const odd = { dbId: 5, schemaClass: 'Person', nickname: 'Al' };
    expect(realPeopleInText(JSON.stringify(odd))).toEqual(['$.nickname']);
  });
});

describe('scrubbing a recordings folder', () => {
  let dir = '';
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('renames each changed body to its new hash, repoints every HAR, and deletes the old', () => {
    dir = mkdtempSync(path.join(tmpdir(), 'scrub-people-'));
    const body = JSON.stringify(answer);
    writeFileSync(path.join(dir, 'old.json'), body);
    const har = (text?: string) =>
      JSON.stringify({
        log: {
          entries: [
            {
              request: { method: 'GET', url: 'http://h/ContentService/data/x' },
              response: {
                status: 200,
                headers: [{ name: 'Content-Length', value: String(body.length) }],
                content: { mimeType: 'application/json', _file: 'old.json' },
              },
            },
            ...(text === undefined
              ? []
              : [
                  { response: { status: 200, headers: [], content: { text, encoding: 'base64' } } },
                ]),
          ],
        },
      });
    writeFileSync(path.join(dir, 'a.har'), har(Buffer.from(body).toString('base64')));
    writeFileSync(path.join(dir, 'b.har'), har());
    writeFileSync(
      path.join(dir, 't.api.json'),
      JSON.stringify({ 'GET /x': { status: 200, headers: {}, body, encoding: 'utf8' } })
    );
    expect(realPeopleIn(dir).length).toBeGreaterThan(0);

    expect(scrubRecordings(dir)).toEqual({ files: 1, hars: 2, inline: 1, probes: 1, deleted: 1 });
    expect(realPeopleIn(dir)).toEqual([]);
    const names = readdirSync(dir).filter((f) => /^[0-9a-f]{40}\.json$/.test(f));
    expect(names).toHaveLength(1);
    const renamed = String(names[0]);
    const content = readFileSync(path.join(dir, renamed));
    // Content-addressed as Playwright names a body: by its SHA-1.
    expect(renamed).toBe(`${createHash('sha1').update(content).digest('hex')}.json`);
    for (const name of ['a.har', 'b.har']) {
      const entry = at(readJson(path.join(dir, name)), 'log', 'entries', 0);
      expect(at(entry, 'response', 'content', '_file')).toBe(renamed);
      expect(at(entry, 'response', 'headers', 0, 'value')).toBe(String(content.length));
    }
    // Again, and nothing changes.
    expect(scrubRecordings(dir)).toEqual({ files: 0, hars: 0, inline: 0, probes: 0, deleted: 0 });
  });
});
