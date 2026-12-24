// @vitest-environment node
//
// The API description (spec 016, US4): generated from the contract, its route
// table held to the service's registry, and the committed file current.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DOCUMENTATION, type JavaDocumentation } from './snapshot-java-documentation.ts';
import {
  DESCRIPTION,
  RENAMED,
  RETIRED,
  componentName,
  components,
  contractRoutes,
  generate,
  servedRoutes,
  written,
} from './generate.ts';

// Each generation takes over a second, and the first two tests about 4.5 s
// alone, near vitest's 5 s default: under the pre-push hook's load, one timed
// out (T024). They have 60 s, as the schema check's do.
describe('the API description', { timeout: 60_000 }, () => {
  it('describes only routes the service serves', () => {
    const served = new Set(servedRoutes());
    expect(contractRoutes().filter((route) => !served.has(route))).toEqual([]);
  });

  it('lists every served route, the ones the contract lacks marked not yet', () => {
    const document = generate();
    const described = new Set(contractRoutes());
    // A route Java documents under narrower paths (/exporter/diagram/{id} as
    // /exporter/diagram/{identifier}.{ext}) is listed as those.
    const narrower = (route: string) => {
      const [method = '', where = ''] = route.split(' ');
      const pattern = new RegExp(`^${where.split(/\{[^}]+\}/).join('[^/]+')}$`);
      return Object.entries(document.paths).filter(
        ([path, operations]) =>
          path !== where && pattern.test(path) && operations[method.toLowerCase()]
      );
    };
    for (const route of servedRoutes()) {
      const [method = '', where = ''] = route.split(' ');
      const operation = document.paths[where]?.[method.toLowerCase()];
      if (!operation) expect(narrower(route), route).not.toEqual([]);
      else
        expect(operation['x-contract'], route).toBe(described.has(route) ? undefined : 'not yet');
    }
  });

  it('documents each operation as Java does, where Java documents it', () => {
    const listing = generate().paths['/ContentService/data/pathways/low/entity/{id}']?.['get'];
    expect(listing?.['operationId']).toBe('getPathwaysFor');
    expect(listing?.['tags']).toEqual(['pathways']);
    const parameters = (listing?.['parameters'] ?? []) as { name: string; in: string }[];
    expect(parameters.map((p) => `${p.in} ${p.name}`)).toEqual([
      'path id',
      'query species',
      'query view',
      'query includeRef',
    ]);
  });

  it('keeps what Java answers with a status besides 200, without its schemas', () => {
    const responses = generate().paths['/ContentService/data/pathways/low/entity/{id}']?.['get']?.[
      'responses'
    ] as Record<string, { description: string; content?: unknown }>;
    expect(Object.keys(responses).sort()).toContain('404');
    const { '200': answer, ...others } = responses;
    expect(JSON.stringify(answer)).toContain('$ref');
    expect(JSON.stringify(others)).not.toContain('$ref');
  });

  it("adds the statuses node answers where Java answers 500: a custom service's failures", () => {
    const responses = generate().paths['/ContentService/interactors/token/{token}']?.['post']?.[
      'responses'
    ] as Record<string, { description: string; content?: unknown }>;
    expect(Object.keys(responses).sort()).toEqual([
      '200',
      '404',
      '406',
      '500',
      '502',
      '503',
      '504',
    ]);
    expect(responses['503']?.description).toContain('too busy');
    expect(responses['502']?.content).toEqual({ 'application/json': {} });
    expect(responses['504']?.description).toContain('timed out');
  });

  it("adds the statuses node answers where Java answers 500: a PSICQUIC service's and Europe PMC's failures", () => {
    // One description, generated once: each generation reads every route.
    const { paths } = generate();
    const statuses = (path: string, method: string) =>
      Object.keys(
        paths[`/ContentService${path}`]?.[method]?.['responses'] as Record<string, unknown>
      ).sort();
    const answered = ['200', '406', '500'];
    expect([
      statuses('/interactors/psicquic/molecule/{resource}/{acc}/details', 'get'),
      statuses('/interactors/psicquic/molecule/{resource}/{acc}/summary', 'get'),
      statuses('/interactors/psicquic/molecules/{resource}/summary', 'post'),
      statuses('/interactors/psicquic/molecules/{resource}/details', 'post'),
      statuses('/citation/static/{id}', 'get'),
    ]).toEqual([
      [...answered, '502', '503', '504'],
      [...answered, '502', '503', '504'],
      [...answered, '502', '503', '504'],
      [...answered, '502'],
      ['200', '404', '502', '504'],
    ]);
  });

  it('adds the statuses node answers where Java answers 500: an analysis token that cannot be read', () => {
    const { paths } = generate();
    const responses = (path: string) =>
      paths[`/ContentService${path}`]?.['get']?.['responses'] as Record<
        string,
        { description: string }
      >;
    for (const path of [
      '/data/eventsHierarchy/{id}',
      '/exporter/diagram/{identifier}.{ext}',
      '/exporter/voronoi/{id}',
    ]) {
      const each = responses(path);
      expect([path, each['400']?.description]).toEqual([
        path,
        expect.stringContaining('the analysis token cannot be decoded'),
      ]);
      expect(each['404']?.description).toContain('does not know the analysis token');
      expect(each['410']?.description).toContain('no longer held');
    }
    // The event PDF's are pdf-export's own (404, 410), unchanged.
    expect(responses('/exporter/document/event/{identifier}.pdf')['410']).toBeUndefined();
    for (const path of ['/exporter/diagram/{identifier}.{ext}', '/exporter/voronoi/{id}'])
      expect(responses(path)['502']?.description).toContain('AnalysisService');
    // Java's own 404, named first.
    expect(responses('/data/eventsHierarchy/{id}')['404']?.description).toMatch(
      /^Species does not match/
    );
    expect(Object.keys(responses('/data/eventsHierarchy/{id}'))).toEqual(
      expect.arrayContaining(['502', '504'])
    );
  });

  it('lists none of the retired Fireworks paths, and the overview search at its own name', () => {
    // Retired 24 Dec 2026: Java documents /exporter/fireworks/ and
    // /search/fireworks*, which the service no longer answers.
    const document = generate();
    // No path, operation id, summary or description names it: only the wire
    // names fixed outside the service, Solr's field and Java's enum value.
    const text = JSON.stringify(document).replace(/"(fireworksSpecies|FIREWORKS_SPECIES)"/g, '');
    expect(text.match(/.{0,60}fireworks.{0,60}/gi) ?? []).toEqual([]);
    const search = document.paths['/ContentService/search/overview']?.['get'];
    // Java's parameters still describe it.
    const names = (search?.['parameters'] ?? []) as { name: string }[];
    expect(names.map((p) => p.name)).toContain('species');
  });

  it('retires only what Java documents and the service no longer serves, and renames only what it serves', () => {
    const java = JSON.parse(readFileSync(DOCUMENTATION, 'utf8')) as JavaDocumentation;
    const documented = Object.entries(java.paths).flatMap(([where, methods]) =>
      Object.keys(methods).map((method) => `${method.toUpperCase()} /ContentService${where}`)
    );
    const served = servedRoutes();
    for (const route of RETIRED)
      expect([route, documented.includes(route), served.includes(route)]).toEqual([
        route,
        true,
        false,
      ]);
    for (const route of Object.keys(RENAMED))
      expect([route, served.includes(route)]).toEqual([route, true]);
  });

  it('is the committed file: regenerate it with `node tools/contract/generate.ts`', () => {
    expect(readFileSync(DESCRIPTION, 'utf8')).toBe(written());
  });

  it('writes the search entry as exactly one of its kinds', () => {
    const entry = generate().components.schemas['SearchEntry'] as {
      oneOf?: unknown[];
      anyOf?: unknown;
    };
    expect(entry.anyOf).toBeUndefined();
    expect(entry.oneOf).toHaveLength(6);
  });

  it('declares every templated path variable, as OpenAPI requires', () => {
    for (const [where, operations] of Object.entries(generate().paths))
      for (const operation of Object.values(operations)) {
        const declared = ((operation['parameters'] ?? []) as { name: string; in: string }[])
          .filter((p) => p.in === 'path')
          .map((p) => p.name);
        const templated = [...where.matchAll(/\{([^}]+)\}/g)].map(([, name]) => name);
        expect(declared, where).toEqual(templated);
      }
  });

  it('refuses two types whose component names would clash', () => {
    expect(() => components({ 'A<B, C>': {}, 'A<B_C>': {} })).toThrow(/clash: A_B_C/);
    expect(Object.keys(components({ 'B<X>': {}, A: {} }))).toEqual(['A', 'B_X']);
  });

  it('names a generic instance as OpenAPI allows', () => {
    expect(componentName('GroupedResult<SearchEntry>')).toBe('GroupedResult_SearchEntry');
    expect(componentName('Map<string, ResultGroup<IconEntry>>')).toBe(
      'Map_string_ResultGroup_IconEntry'
    );
    expect(Object.keys(generate().components.schemas).every((name) => /^[\w.-]+$/.test(name))).toBe(
      true
    );
  });
});
