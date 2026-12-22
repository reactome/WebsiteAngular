// @vitest-environment node
//
// /data/orthology/{id}/species/{speciesId} when nothing is found (spec 006
// T116): a species that is no species -- a taxId where a dbId is asked for,
// an unknown dbId -- or one with no counterpart of the object. Java answers
// its 500 with no message for each (the controller takes the first of an
// empty list); node answers the 404 naming the id and the species, as for an
// id that is no id (decided 21 Dec 2026, declared). The graph is a stand-in.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/** Mouse's dbId in the stand-in graph; the one counterpart it holds. */
const MOUSE = 48892;
const COUNTERPART = { id: 7, labels: ['Pathway', 'Event', 'DatabaseObject'], props: { dbId: 7 } };
vi.mock('./graph.ts', () => ({
  read: async (cypher: string, params: { speciesId?: { toString(): string } }) =>
    cypher.includes('inferredTo') && String(params.speciesId) === String(MOUSE)
      ? [{ o: COUNTERPART }]
      : [],
  configured: () => true,
  close: async () => {},
  envSetting: () => '',
}));

const { app } = await import('./server.ts');

let base: string;
let server: Server;
beforeAll(async () => {
  await new Promise<void>((resolve) => {
    server = app().listen(0, '127.0.0.1', () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const envelope = async (path: string): Promise<[number, string, string[]]> => {
  const response = await fetch(`${base}/ContentService/data/orthology/${path}`);
  const body = (await response.json()) as { reason: string; messages: string[] };
  return [response.status, body.reason, body.messages];
};

describe('/data/orthology/{id}/species/{speciesId} with nothing found', () => {
  it('is the counterpart where there is one', async () => {
    const response = await fetch(
      `${base}/ContentService/data/orthology/R-HSA-177929/species/${MOUSE}`
    );
    expect(response.status).toBe(200);
  });

  for (const species of ['10090', '9999999999', '48887'])
    it(`is the 404 naming id and species for species ${species}, never Java's 500`, async () => {
      expect(await envelope(`R-HSA-177929/species/${species}`)).toEqual([
        404,
        'NOT_FOUND',
        [`No orthology found for 'R-HSA-177929' in species '${species}'`],
      ]);
    });
});
