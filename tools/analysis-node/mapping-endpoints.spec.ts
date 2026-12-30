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
      await post('/mapping/', 'P00001', { 'content-type': 'text/plain; charset=UTF-16' }),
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
