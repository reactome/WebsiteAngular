// @vitest-environment node
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadData } from './data-state.ts';
import { app } from './server.ts';

/**
 * The `mapping` family (spec 040 T031, contracts/operations.md 11-14) over
 * HTTP, on the exporter's fixture (deploy/analysis-export, FlatTest): P00001
 * human, Q00005 its mouse orthologue, GENE1 an HGNC name of P00001, ChEBI
 * 15377 with no species, and Q99999 an interactor of P00001. The answers'
 * order is Java's, measured on JDK 11 with analysis-core's own MapSet.
 */
const FIXTURE = join(__dirname, '../../deploy/analysis-export/src/test/resources/fixture.flat');

let server: Server;
let base = '';
beforeAll(async () => {
  const state = await loadData(FIXTURE, 99);
  await new Promise<void>((resolve) => {
    server = app(() => state).listen(0, '127.0.0.1', () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const TEXT = { 'content-type': 'text/plain' };
const post = async (path: string, body: BodyInit, headers: Record<string, string> = TEXT) => {
  const response = await fetch(`${base}/AnalysisService${path}`, { method: 'POST', body, headers });
  return {
    status: response.status,
    type: response.headers.get('content-type'),
    body: await response.text(),
  };
};
const upload = (file: string | null, fields: Record<string, string> = {}) => {
  const form = new FormData();
  if (file !== null) form.append('file', new Blob([file], { type: 'text/plain' }), 'ids.txt');
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  return form;
};
const entity = (identifier: string, ...mapsTo: string[]) => ({
  identifier,
  mapsTo: mapsTo.map((m) => ({ resource: m.split(':')[0], identifier: m.split(':')[1] })),
});
/** Java's envelope, with its trailing newline. */
const envelope = (code: number, reason: string, messages: string[]) =>
  `${JSON.stringify({ code, reason, messages })}\n`;
const springBody = (body: string) => JSON.parse(body) as Record<string, unknown>;

describe('the four mapping operations', () => {
  it('map posted text, as Java writes it', async () => {
    const { status, type, body } = await post('/mapping/', 'P00001 Q00005 NOPE');
    expect([status, type]).toEqual([200, 'application/json;charset=UTF-8']);
    expect(body).toBe(
      '[{"identifier":"NOPE","mapsTo":[]},' +
        '{"identifier":"Q00005","mapsTo":[{"resource":"UNIPROT","identifier":"Q00005"}]},' +
        '{"identifier":"P00001","mapsTo":[{"resource":"UNIPROT","identifier":"P00001"}]}]'
    );
  });

  it('project to human on the projection routes, text and upload', async () => {
    const expected = [
      entity('NOPE'),
      entity('Q00005', 'UNIPROT:P00001'),
      entity('P00001', 'UNIPROT:P00001'),
    ];
    for (const answer of [
      await post('/mapping/projection', 'P00001 Q00005 NOPE'),
      // Spring's trailing slash, as the corpus's ReactomeGSA case sends it.
      await post('/mapping/projection/', 'P00001 Q00005 NOPE'),
      await post('/mapping/form/projection', upload('P00001\tQ00005 NOPE'), {}),
    ])
      expect([answer.status, JSON.parse(answer.body)]).toEqual([200, expected]);
    const unprojected = await post('/mapping/form', upload('P00001 Q00005 NOPE'), {});
    expect(JSON.parse(unprojected.body)).toEqual([
      entity('NOPE'),
      entity('Q00005', 'UNIPROT:Q00005'),
      entity('P00001', 'UNIPROT:P00001'),
    ]);
  });

  it('map a gene name, a small molecule and a lower-case accession', async () => {
    const { body } = await post('/mapping/projection', '15377\nGENE1\nP00002\np00004\n');
    expect(JSON.parse(body)).toEqual([
      entity('15377', 'CHEBI:15377'),
      entity('GENE1', 'UNIPROT:P00001'),
      entity('P00002', 'UNIPROT:P00002'),
      entity('p00004', 'UNIPROT:P00004'),
    ]);
  });

  it('report interactors when asked, from the query or an upload’s field', async () => {
    const interactor = {
      identifier: 'Q99999',
      mapsTo: [
        {
          resource: 'UNIPROT',
          identifier: 'Q99999',
          interactsWith: [{ resource: 'UNIPROT', identifier: 'P00001' }],
        },
      ],
    };
    for (const answer of [
      await post('/mapping/?interactors=true', 'Q99999 P00001'),
      await post('/mapping/?interactors=YES&interactors=no', 'Q99999 P00001'),
      await post('/mapping/form', upload('Q99999 P00001', { interactors: 'on' }), {}),
    ])
      expect(JSON.parse(answer.body)).toEqual([interactor, entity('P00001', 'UNIPROT:P00001')]);
    for (const query of ['', '?interactors=', '?interactors=false', '?interactors=0'])
      expect(JSON.parse((await post(`/mapping/${query}`, 'Q99999 P00001')).body)).toEqual([
        entity('Q99999'),
        entity('P00001', 'UNIPROT:P00001'),
      ]);
  });

  it('read the body in the charset its Content-Type names', async () => {
    const latin1 = Buffer.from('P00001 é', 'latin1');
    const { body } = await post('/mapping/', latin1, {
      'content-type': 'text/plain; charset=ISO-8859-1',
    });
    expect(JSON.parse(body)).toEqual([entity('é'), entity('P00001', 'UNIPROT:P00001')]);
  });
});

describe('a caller’s wrong input', () => {
  it('is Spring’s 400 for no body, and for a flag it cannot read', async () => {
    for (const answer of [
      await post('/mapping/', ''),
      await post('/mapping/?interactors=maybe', 'P00001'),
      await post('/mapping/?importableOnly=2', 'P00001'),
      // Java's null Boolean, which it unboxes into its 500: declared.
      await post('/mapping/?interactors=%20', 'P00001'),
      await post('/mapping/form', upload(null, { other: 'x' }), {}),
    ]) {
      expect([answer.status, answer.type]).toEqual([400, 'application/json;charset=UTF-8']);
      expect(springBody(answer.body)).toMatchObject({ status: 400, error: 'Bad Request' });
    }
  });

  it('is the parser’s 400 in Java’s envelope', async () => {
    const { status, body } = await post('/mapping/projection', '#P00001');
    expect([status, body]).toEqual([
      400,
      envelope(400, 'Bad Request', ['A single line input cannot start with hash or comment.']),
    ]);
  });

  it('is 415 for an empty file, and for a body the mapping does not consume', async () => {
    const empty = await post('/mapping/form', upload(''), {});
    expect([empty.status, empty.body]).toEqual([415, envelope(415, 'Unsupported Media Type', [])]);
    for (const answer of [
      await post('/mapping/', 'P00001', { 'content-type': 'application/json' }),
      await post('/mapping/', new Uint8Array([0x50]), {}),
      await post('/mapping/form', 'P00001'),
      // 415 before the Accept's 406, as Spring matches consumes first.
      await post('/mapping/', 'P00001', { 'content-type': 'text/csv', accept: 'application/json' }),
    ]) {
      expect(answer.status).toBe(415);
      expect(springBody(answer.body)).toMatchObject({
        status: 415,
        error: 'Unsupported Media Type',
      });
    }
  });

  it('is 406, with no body, for an Accept that takes no JSON', async () => {
    const answer = await post('/mapping/', 'P00001', { ...TEXT, accept: 'image/png' });
    expect([answer.status, answer.body]).toEqual([406, '']);
  });

  it('is the upload’s 400 where commons-fileupload refuses it, before any other check', async () => {
    const answer = await post('/mapping/', '--x\r\n', { 'content-type': 'multipart/form-data' });
    expect([answer.status, answer.body]).toEqual([
      400,
      envelope(400, 'Bad Request', [
        'Failed to parse multipart servlet request; nested exception is org.apache.commons.fileupload.FileUploadException: the request was rejected because no multipart boundary was found',
      ]),
    ]);
    const unended = await post(
      '/mapping/form',
      '--b\r\nContent-Disposition: form-data; name="file"; filename="a"\r\n\r\nP00001',
      {
        'content-type': 'multipart/form-data; boundary=b',
      }
    );
    expect(unended.body).toBe(
      envelope(400, 'Bad Request', [
        'Failed to parse multipart servlet request; nested exception is org.apache.commons.fileupload.FileUploadBase$IOFileUploadException: Processing of multipart/form-data request failed. Stream ended unexpectedly',
      ])
    );
  });

  it('is 413 for an upload past 50 MB', async () => {
    const answer = await post('/mapping/form', upload('P'.repeat(52_428_801)), {});
    expect([answer.status, answer.body]).toEqual([
      413,
      envelope(413, 'Payload Too Large', ['Maximum upload size of 50 MB per attachment exceeded']),
    ]);
  });

  it('is Spring’s 404 for /mapping without its slash, and 405 for a GET', async () => {
    expect((await post('/mapping', 'P00001')).status).toBe(404);
    const get = await fetch(`${base}/AnalysisService/mapping/projection`);
    expect([get.status, get.headers.get('allow')]).toEqual([405, 'POST,OPTIONS']);
  });
});

describe('what the review of #1550 found', () => {
  const multipart = (parts: string, boundary = 'b') =>
    post('/mapping/form', `${parts}--${boundary}--\r\n`, {
      'content-type': `multipart/form-data; boundary=${boundary};`,
    });
  const part = (name: string, value: string, file = false) =>
    `--b\r\nContent-Disposition: form-data; name="${name}"${file ? '; filename="f.txt"' : ''}\r\n\r\n${value}\r\n`;

  it('reads an upload of 40,000 fields of one name in linear time', async () => {
    const started = Date.now();
    const answer = await multipart(part('x', 'v').repeat(40_000) + part('file', 'P00001', true));
    expect(answer.status).toBe(200);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('keeps an upload’s first file of a field, and finds a boundary before a trailing `;`', async () => {
    const answer = await multipart(part('file', 'P00001', true) + part('file', 'P00002', true));
    expect(JSON.parse(answer.body)).toEqual([entity('P00001', 'UNIPROT:P00001')]);
  });

  it('passes over a Content-Type parameter with no `=`, as MimeTypeUtils does', async () => {
    for (const type of ['text/plain;', 'text/plain; foo'])
      expect((await post('/mapping/', 'P00001', { 'content-type': type })).status).toBe(200);
  });

  it('reads the JDK’s other names for its charsets, and refuses another before the body and the Accept', async () => {
    for (const charset of ['l1', 'cp819', 'ISO8859-1', 'ANSI_X3.4-1968', 'UTF8'])
      expect(
        JSON.parse(
          (await post('/mapping/', 'P00001', { 'content-type': `text/plain;charset=${charset}` }))
            .body
        )
      ).toEqual([entity('P00001', 'UNIPROT:P00001')]);
    for (const headers of [
      { 'content-type': 'text/plain;charset=bogus' },
      { 'content-type': 'text/plain;charset=bogus', accept: 'image/png' },
    ])
      expect((await post('/mapping/', '', headers)).status).toBe(415);
  });

  it('reads a body with a Content-Encoding as sent, as Tomcat does', async () => {
    const answer = await post('/mapping/', 'P00001', { ...TEXT, 'content-encoding': 'gzip' });
    expect(JSON.parse(answer.body)).toEqual([entity('P00001', 'UNIPROT:P00001')]);
  });

  it('parses before it judges a blank flag, as Java unboxes it only in getMapping', async () => {
    const answer = await post('/mapping/?interactors=%20', '#P00001');
    expect(answer.body).toBe(
      envelope(400, 'Bad Request', ['A single line input cannot start with hash or comment.'])
    );
    // Two empty values: Spring takes the first, with no default, so null.
    expect((await post('/mapping/?interactors=&interactors=', 'P00001')).status).toBe(400);
  });

  it('answers sixteen identifiers of one hash, a tree bin in Java', async () => {
    const ids = ['Aa', 'BB'].flatMap((a) =>
      ['Aa', 'BB'].flatMap((b) =>
        ['Aa', 'BB'].flatMap((c) => ['Aa', 'BB'].map((d) => a + b + c + d))
      )
    );
    const answer = await post('/mapping/', ids.join('\n'));
    expect(answer.status).toBe(200);
    expect((JSON.parse(answer.body) as unknown[]).length).toBe(16);
  });

  it('writes a control character as Jackson does, upper-case', async () => {
    const answer = await post('/mapping/', 'AB\u001fCD');
    expect(answer.body).toBe('[{"identifier":"AB\\u001FCD","mapsTo":[]}]');
  });

  it("writes a pair of surrogates as Jackson's UTF-8 generator does, each escaped (#1592's review)", async () => {
    const answer = await post('/mapping/', 'X\u{1F600}Y');
    expect(answer.body).toBe('[{"identifier":"X\\uD83D\\uDE00Y","mapsTo":[]}]');
  });
});

/**
 * What the periodic review of 30 Dec 2026 found, each answered otherwise
 * than Java (tasks.md, T032a): the Content-Type, the flags and the upload as
 * Spring 5.3.24, Tomcat and Tika 2.0.0 read them, through java-compat, where
 * content-node measured them (media-type.spec.ts, servlet-parameters.spec.ts,
 * service.spec.ts's springBoolean, tika-sniff.spec.ts).
 */
describe('what the periodic review of 30 Dec 2026 found (T032a)', () => {
  /** The identifiers of a mapping's answer, sorted (Java's order is its hash's, not asked here), or what else it is. */
  const identifiers = (body: string) => {
    const read: unknown = JSON.parse(body);
    return Array.isArray(read)
      ? (read as { identifier: string }[]).map((e) => e.identifier).sort()
      : read;
  };
  const utf8 = Buffer.from('P00001 é', 'utf8');
  const typed = (type: string) => post('/mapping/', utf8, { 'content-type': type });

  it('reads a quoted charset, and only a parameter spelt exactly `charset`', async () => {
    for (const type of [
      "text/plain;charset='utf-8'",
      // `Charset` names no charset for Spring: UTF-8, whatever it says.
      'text/plain;Charset=ISO-8859-1',
      'text/plain;Charset=bogus',
    ]) {
      const answer = await typed(type);
      expect([type, answer.status, identifiers(answer.body)]).toEqual([type, 200, ['P00001', 'é']]);
    }
    // The last `charset` stands, though a later `Charset` replaces it among the parameters.
    const replaced = await typed('text/plain;charset=ISO-8859-1;Charset=UTF-8');
    expect(identifiers(replaced.body)).toEqual(['P00001', 'Ã©']);
  });

  it('is Spring’s 415 for a parameter MediaType refuses', async () => {
    for (const parameter of ['foo=', 'x=a b', 'q=2']) {
      const answer = await post('/mapping/', 'P00001', {
        'content-type': `text/plain;${parameter}`,
      });
      expect([parameter, answer.status]).toEqual([parameter, 415]);
      expect(springBody(answer.body)).toMatchObject({ status: 415 });
    }
  });

  it('reads a flag as Spring’s editor does, and drops a malformed pair as Tomcat does', async () => {
    const yes = await post('/mapping/?interactors=ye%C5%BF', 'Q99999');
    expect(JSON.parse(yes.body)).toEqual([
      {
        identifier: 'Q99999',
        mapsTo: [
          {
            resource: 'UNIPROT',
            identifier: 'Q99999',
            interactsWith: [{ resource: 'UNIPROT', identifier: 'P00001' }],
          },
        ],
      },
    ]);
    for (const query of ['?interactors=fal%C5%BFe', '?interactors=%zz']) {
      const answer = await post(`/mapping/${query}`, 'Q99999');
      expect([query, answer.status, answer.body]).toEqual([
        query,
        200,
        JSON.stringify([entity('Q99999')]),
      ]);
    }
  });

  it('reads a charset the JDK has, node’s own 415 where it cannot show it reads as Java', async () => {
    // Read as the JDK's UTF-16 reads it: big-endian, with no byte-order mark.
    const utf16 = await post('/mapping/', 'P00001', {
      'content-type': 'text/plain;charset=UTF-16',
    });
    expect([utf16.status, identifiers(utf16.body)]).toEqual([200, ['倰〰〱']]);
    // GBK's 84 cut short at the end (documentation/declared-differences.md, multi-byte charsets).
    const gbk = await post('/mapping/', Buffer.from([0x50, 0x84]), {
      'content-type': 'text/plain;charset=GBK',
    });
    expect([gbk.status, gbk.body]).toEqual([
      415,
      envelope(415, 'Unsupported Media Type', ['This service cannot read a body in GBK']),
    ]);
  });

  it('reads an upload’s flags in their parts’ charsets, as Spring’s resolver does', async () => {
    const parts = (flag: Buffer, type: string) =>
      Buffer.concat([
        Buffer.from(
          `--b\r\nContent-Disposition: form-data; name="interactors"\r\nContent-Type: ${type}\r\n\r\n`
        ),
        flag,
        Buffer.from(
          '\r\n--b\r\nContent-Disposition: form-data; name="file"; filename="f.txt"\r\n\r\nQ99999\r\n--b--\r\n'
        ),
      ]);
    const send = (flag: Buffer, type: string) =>
      post('/mapping/form', parts(flag, type), {
        'content-type': 'multipart/form-data; boundary=b',
      });
    // UTF-16 "on": read in the part's charset, so true.
    const on = await send(Buffer.from([0, 0x6f, 0, 0x6e]), 'text/plain; charset=UTF-16');
    expect(identifiers(on.body)).toEqual(['Q99999']);
    expect(on.body).toContain('interactsWith');
    const gbk = await send(Buffer.from([0x84]), 'text/plain; charset=GBK');
    expect([gbk.status, gbk.body]).toEqual([
      415,
      envelope(415, 'Unsupported Media Type', ['This service cannot read a form field in GBK']),
    ]);
    // A part's type MediaType refuses: Java's resolver throws (its 500); here Spring's 400, declared.
    const refused = await send(Buffer.from('true'), 'text/plain; foo=');
    expect(refused.status).toBe(400);
    expect(springBody(refused.body)).toMatchObject({ status: 400, error: 'Bad Request' });
  });

  it('is Spring’s 400 for a missing file before node’s own 415 for a field it cannot read', async () => {
    // Java decodes the field, then finds no `file` part: MissingServletRequestPartException.
    const body = Buffer.concat([
      Buffer.from(
        '--b\r\nContent-Disposition: form-data; name="interactors"\r\nContent-Type: text/plain; charset=GBK\r\n\r\n'
      ),
      Buffer.from([0x84]),
      Buffer.from('\r\n--b--\r\n'),
    ]);
    const answer = await post('/mapping/form', body, {
      'content-type': 'multipart/form-data; boundary=b',
    });
    expect(answer.status).toBe(400);
    expect(springBody(answer.body)).toMatchObject({ status: 400, error: 'Bad Request' });
  });

  it('takes an upload’s field before the query’s value, as Spring does', async () => {
    const answer = await post(
      '/mapping/form?interactors=true',
      upload('Q99999', { interactors: 'false' }),
      {}
    );
    expect([answer.status, answer.body]).toEqual([200, JSON.stringify([entity('Q99999')])]);
  });

  it('is Java’s 415 for an uploaded file Tika does not call text', async () => {
    const form = new FormData();
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from('\nP00001\n'),
    ]);
    form.append('file', new Blob([png], { type: 'image/png' }), 'ids.png');
    const answer = await post('/mapping/form', form, {});
    expect([answer.status, answer.body]).toEqual([
      415,
      envelope(415, 'Unsupported Media Type', []),
    ]);
  });
});
