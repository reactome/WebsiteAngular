import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';

// Which backend `ng serve` sends a request to. The dev server does not use
// proxy.conf.js as written: Angular's loader rewrites every glob key into a
// regex and re-inserts it at the end of the table, and Vite then takes the
// first key that matches. A specific entry written above a general one can
// still lose to it (#318). So the table is read through Angular's own loader,
// and matched by Vite's rule, rather than read off the file.

type Entry = { target?: string };

const root = process.cwd();
// By file: the package does not export its loader, and this is the code that
// decides what `ng serve` does.
const load = createRequire(path.join(root, 'package.json'))(
  path.join(root, 'node_modules/@angular/build/src/utils/load-proxy-config.js')
) as {
  loadProxyConfiguration(root: string, file: string): Promise<Record<string, Entry>>;
};

/** Vite's doesProxyContextMatchUrl: a `^` key is a regex, anything else a prefix. */
const matches = (context: string, url: string) =>
  (context.startsWith('^') && new RegExp(context).test(url)) || url.startsWith(context);

async function contextOf(url: string) {
  const table = await load.loadProxyConfiguration(root, 'proxy.conf.js');
  const context = Object.keys(table).find((key) => matches(key, url));
  return { context, target: context && table[context]?.target };
}
async function targetOf(url: string) {
  return (await contextOf(url)).target;
}

const contentNode = process.env['CONTENT_NODE_TARGET'] || 'http://127.0.0.1:4400';

/**
 * That a URL goes to the content service -- and with a trailing slash too,
 * which Spring matches on every endpoint, so it must reach node once Java is
 * switched off.
 */
async function expectContentNode(url: string) {
  const [path, query] = url.split(/(?=\?)/);
  const slashed = path.endsWith('/') ? url : `${path}/${query ?? ''}`;
  expect([url, await targetOf(url)]).toEqual([url, contentNode]);
  expect([slashed, await targetOf(slashed)]).toEqual([slashed, contentNode]);
}
const backend = process.env['REACTOME_BACKEND'] || 'http://localhost:8080';

const analysisGateway = process.env['ANALYSIS_GATEWAY_TARGET'] || 'http://127.0.0.1:4350';

describe('the dev server proxy', () => {
  // The analysis gateway's own answer (spec 034): how many of an analysis's
  // identifiers were found. Everything else of the AnalysisService's stays
  // with Tomcat, the mapping it is counted from too.
  for (const url of [
    '/AnalysisService/token/MjAyNjExMjQwMzQzMDRfMTM%3D/counts/TOTAL',
    '/AnalysisService/token/MjAyNjExMjQwMzQzMDRfMTM%3D/counts/UNIPROT/',
    '/AnalysisService/token/MjAyNjExMjQwMzQzMDRfMTM%3D/counts',
  ])
    it(`sends ${url} to the analysis gateway`, async () => {
      expect(await targetOf(url)).toBe(analysisGateway);
    });
  for (const url of [
    '/AnalysisService/token/MjAyNjExMjQwMzQzMDRfMTM%3D',
    '/AnalysisService/token/MjAyNjExMjQwMzQzMDRfMTM%3D/counts/TOTAL/x',
    '/AnalysisService/download/MjAyNjExMjQwMzQzMDRfMTM%3D/entities/found/TOTAL/mapping.csv',
  ])
    it(`leaves ${url} with Tomcat`, async () => {
      expect(await targetOf(url)).toBe(backend);
    });

  for (const list of [
    'authoredPathways',
    'authoredReactions',
    'reviewedPathways',
    'reviewedReactions',
  ]) {
    it(`sends a person's ${list} to the content service`, async () => {
      await expectContentNode(`/ContentService/data/person/0000-0002-1825-0097/${list}`);
      await expectContentNode(`/ContentService/data/person/68285/${list}?page=1`);
    });
  }

  it('sends the species overview to the content service', async () => {
    await expectContentNode('/ContentService/exporter/voronoi/Homo_sapiens.svg');
  });

  it("sends a diagram's image and PowerPoint to the content service", async () => {
    await expectContentNode('/ContentService/exporter/diagram/R-HSA-109606.svg');
    await expectContentNode(
      '/ContentService/exporter/diagram/R-HSA-5205685.png?quality=7&sel=R-HSA-1'
    );
    await expectContentNode('/ContentService/exporter/diagram/109606.PPTX');
    await expectContentNode('/ContentService/exporter/diagram/R-HSA-109606.pptx');
    await expectContentNode('/ContentService/exporter/diagram/R-HSA-109606.1.pptx?sel=R-HSA-1');
  });

  it("sends a reaction's layout, image and PowerPoint to the content service", async () => {
    for (const id of ['R-HSA-6805479', '6805479', 'R-HSA-6805479.3'])
      await expectContentNode(`/ContentService/exporter/reaction/${id}/diagram`);
    await expectContentNode('/ContentService/exporter/reaction/R-HSA-6805479.png');
    await expectContentNode('/ContentService/exporter/reaction/R-HSA-6805479.3.svg?quality=5');
    await expectContentNode('/ContentService/exporter/reaction/6805479.jpg?flg=TP53');
    await expectContentNode('/ContentService/exporter/reaction/R-HSA-6805479.PPTX');
    await expectContentNode('/ContentService/exporter/reaction/R-HSA-6805479.pptx');
    await expectContentNode('/ContentService/exporter/reaction/R-HSA-6805479.3.pptx?flg=TP53');
  });

  for (const id of ['70486', 'R-HSA-70486.4', 'REACT_1081', 'UniProt:P04637']) {
    it(`sends the stable id of ${id} to the content service`, async () => {
      await expectContentNode(`/ContentService/data/query/${id}/stId`);
    });
  }

  it("sends the Reacfoam's tree to the content service, in every form", async () => {
    // Pathways only or not, with a token or not, with a trailing slash.
    for (const path of [
      '9606',
      '9606/',
      '9606?pathwaysOnly=true',
      '9606?pathwaysOnly=true&token=x',
    ])
      await expectContentNode(`/ContentService/data/eventsHierarchy/${path}`);
  });

  for (const id of ['R-HSA-5672965', '5672965', 'REACT_111102.2']) {
    it(`sends the ancestors of ${id} to the content service`, async () => {
      await expectContentNode(`/ContentService/data/event/${id}/ancestors`);
    });
  }

  for (const url of [
    '/ContentService/data/pathways/low/entity/R-HSA-199420',
    '/ContentService/data/pathways/low/entity/R-HSA-199420?species=9606',
    '/ContentService/data/pathways/low/entity/R-ALL-113592?species=Homo%20sapiens',
    '/ContentService/data/pathways/low/entity/R-HSA-199420/allForms',
    '/ContentService/data/pathways/low/entity/R-HSA-199420/allForms?species=9606',
    '/ContentService/data/pathways/low/diagram/entity/R-HSA-199420',
    '/ContentService/data/pathways/low/diagram/entity/199420?species=9606',
    '/ContentService/data/pathways/low/diagram/entity/R-HSA-199420/allForms',
    '/ContentService/data/complex/R-HSA-5672601/subunits',
    '/ContentService/data/complex/5672601/subunits?excludeStructures=true',
    '/ContentService/data/complexes/UniProt/P00533',
    '/ContentService/data/complexes/(%3Fi)uniprot/P00533',
    '/ContentService/data/pathway/R-HSA-109606/containedEvents',
    '/ContentService/data/pathway/109606/containedEvents/stId',
    '/ContentService/data/pathway/R-HSA-109606/containedEvents/',
    '/ContentService/data/discover/R-HSA-109581',
    '/ContentService/data/discover/109581/',
    '/ContentService/data/mapping/UniProt/P04637/reactions',
    '/ContentService/data/mapping/UniProt/P04637/pathways?species=9606',
    '/ContentService/data/mapping/GO/GO:0006915/pathways/',
    '/ContentService/references/mapping/P36897',
    '/ContentService/references/mapping/P36897/xrefs?dbFilter=ENSEMBL',
    '/ContentService/references/mapping/xrefs?page=1&pageSize=10',
  ]) {
    it(`sends ${url} to the content service`, async () => {
      await expectContentNode(url);
    });
  }

  for (const url of [
    '/ContentService/data/query/enhanced/v2/R-HSA-70486',
    '/ContentService/data/query/enhanced/v2/uniprot:P01112?summariseReferenceEntity=true&includeRef=true',
    '/ContentService/data/query/enhanced/R-HSA-70486',
    '/ContentService/data/query/enhanced/70486?includeRef=true',
    // Java's /query/enhanced/{id} with the id `normalPathway`, not
    // /query/{id}/normalPathway with the id `enhanced`.
    '/ContentService/data/query/enhanced/normalPathway',
  ]) {
    it(`sends ${url} to the content service`, async () => {
      await expectContentNode(url);
    });
  }

  for (const url of [
    '/ContentService/data/entity/R-HSA-109796/in-depth',
    '/ContentService/data/entity/109796/in-depth?includeRef=true&view=nested-aggregated',
    '/ContentService/data/event/R-HSA-69620/in-depth?maxDepth=2',
  ]) {
    it(`sends ${url} to the content service`, async () => {
      await expectContentNode(url);
    });
  }

  for (const url of [
    '/ContentService/data/person/68285',
    '/ContentService/data/person/0000-0002-3218-5631?view=nested',
    '/ContentService/data/person/68285/publications',
  ]) {
    it(`sends ${url} to the content service`, async () => {
      await expectContentNode(url);
    });
  }

  for (const url of [
    '/ContentService/data/query/R-HSA-70486',
    '/ContentService/data/query/70486?view=nested-aggregated',
    '/ContentService/data/query/R-HSA-70486?includeRef=true',
  ]) {
    it(`sends ${url} to the content service`, async () => {
      await expectContentNode(url);
    });
  }

  for (const url of [
    '/ContentService/data/query/R-HSA-6802957/normalPathway',
    '/ContentService/data/query/6802957/normalPathway?x=1',
    // Every attribute, in any case, as Java's getter lookup ignores case.
    '/ContentService/data/query/70486/displayName',
    '/ContentService/data/query/70486/NORMALPATHWAY',
    '/ContentService/data/query/70486/normalPathways',
    '/ContentService/data/query/R-HSA-109581/hasEvent/',
    // Java's more specific /query/abridged/{id} takes this, reading the
    // attribute's name as the id, as /query/enhanced/{id} does.
    '/ContentService/data/query/abridged/stId',
    '/ContentService/data/query/abridged/70486',
    '/ContentService/data/query/abridged/70486/hasEvent',
    '/ContentService/data/query/abridged/70486/more/',
    // Java's own /query/{id}/more, not an attribute called more.
    '/ContentService/data/query/70486/more',
    '/ContentService/data/query/70486/more/',
    '/ContentService/data/person/68285/firstname',
    '/ContentService/data/person/68285/authoredPathwaysAndMore',
  ]) {
    it(`sends ${url} to the content service`, async () => {
      await expectContentNode(url);
    });
  }

  for (const url of [
    '/ContentService/data/entity/R-HSA-199420/otherForms',
    '/ContentService/data/entity/R-HSA-199420/componentOf',
    '/ContentService/data/entity/199420/componentOf/',
  ]) {
    it(`sends ${url} to the content service`, async () => {
      await expectContentNode(url);
    });
  }

  for (const url of [
    '/ContentService/data/database/version',
    '/ContentService/data/database/name',
    '/ContentService/data/pathways/top/9606',
    '/ContentService/data/pathways/top/Homo+sapiens',
  ]) {
    it(`sends ${url} to the content service`, async () => {
      await expectContentNode(url);
    });
  }

  it('sends the participants of an event to the content service', async () => {
    await expectContentNode('/ContentService/data/participants/R-HSA-5672965');
    await expectContentNode('/ContentService/data/participants/5672965?x=1');
  });

  it('sends the reference entities of an event to the content service', async () => {
    await expectContentNode('/ContentService/data/participants/R-HSA-5672965/referenceEntities');
  });

  it('sends the physical entities of an event to the content service', async () => {
    await expectContentNode(
      '/ContentService/data/participants/R-HSA-5672965/participatingPhysicalEntities'
    );
    await expectContentNode(
      '/ContentService/data/participants/5672965/participatingPhysicalEntities/'
    );
  });

  for (const url of [
    '/ContentService/data/detail/R-HSA-199420/locationsInPWB',
    '/ContentService/data/detail/199420/locationsInPWB?directParticipants=true',
    '/ContentService/data/detail/REACT_13069/locationsInPWB?omitNonDisplayableItems=false',
    '/ContentService/data/detail/R-HSA-199420/getReverseGraph',
    '/ContentService/data/detail/199420/getReverseGraph?directParticipants=true',
    '/ContentService/data/detail/R-HSA-109581/getSubGraph',
    '/ContentService/data/detail/R-HSA-109581.6/getSubGraph',
  ]) {
    it(`sends ${url} to the content service`, async () => {
      await expectContentNode(url);
    });
  }

  for (const url of [
    '/ContentService/data/schema/Pathway/count',
    '/ContentService/data/schema/Pathway/count?species=9606',
    '/ContentService/data/schema/DatabaseObject/count',
    '/ContentService/data/schema/Pathway/min?page=1&offset=20000',
    '/ContentService/data/schema/Pathway/min?page=2&offset=25&species=Homo%20sapiens',
    '/ContentService/data/schema/CandidateSet$AjcClosure5/min?page=1&offset=1',
    '/ContentService/data/schema/model',
    '/ContentService/data/schema/model?x=1',
    '/ContentService/data/schema/Pathway/attributes',
    '/ContentService/data/schema/Pathway/referrals',
    '/ContentService/data/schema/Trackable/referrals?x=1',
    '/ContentService/data/schema/Pathway$AjcClosure5/attributes',
    // Not a class, which node answers with Java's 500, as Java does.
    '/ContentService/data/schema/model/attributes',
  ]) {
    it(`sends ${url} to the content service`, async () => {
      await expectContentNode(url);
    });
  }

  for (const url of [
    '/ContentService/data/orthology/R-HSA-69620/species/48892',
    '/ContentService/data/orthology/69620/species/0xBEFC?view=nested',
    // The POST the species selector sends.
    '/ContentService/data/orthologies/ids/species/48892',
  ]) {
    it(`sends ${url} to the content service`, async () => {
      await expectContentNode(url);
    });
  }

  for (const url of [
    '/ContentService/interactors/static/molecule/P04637/details',
    '/ContentService/interactors/static/molecule/P04637/details?page=1&pageSize=3',
    '/ContentService/interactors/static/molecule/enhanced/Q9BXM7-1/details',
    '/ContentService/interactors/static/molecule/P04637/withEntities',
    // The diagram's POST, for every protein in it.
    '/ContentService/interactors/static/molecules/details',
    '/ContentService/interactors/static/molecule/P04637/summary',
    '/ContentService/interactors/static/molecules/summary',
    '/ContentService/interactors/static/molecule/P04637/pathways?species=Homo%20sapiens',
  ]) {
    it(`sends ${url} to the content service`, async () => {
      await expectContentNode(url);
    });
  }

  for (const url of [
    '/ContentService/search/suggest?query=apop',
    '/ContentService/search/spellcheck?query=apoptosys',
    '/ContentService/search/suggest',
    '/ContentService/search/facet',
    '/ContentService/search/icon/facet',
    '/ContentService/search/facet_query?query=TP53&species=Homo%20sapiens',
    '/ContentService/search/icon/query?query=x',
    '/ContentService/search/icon/R-ICO-013428',
    '/ContentService/search/diagram/R-HSA-8848021?query=MAD',
    '/ContentService/search/diagram/R-HSA-68886/occurrences/R-HSA-141433',
    '/ContentService/search/diagram/summary?query=KIF&diagram=R-HSA-8848021',
    '/ContentService/search/diagram/R-HSA-446203/flag?query=CTSA',
    '/ContentService/search/overview/flag?query=KNTC1&species=Mus%20musculus',
    '/ContentService/search/pathways/of/227785?fields=ST_ID&directlyInDiagram=true',
    '/ContentService/search/overview?query=KNTC1',
    '/ContentService/search/overview/?query=MAD2&species=Homo%20sapiens',
    '/ContentService/search/query?query=TP53&cluster=true&Start%20row=0&rows=30',
    '/ContentService/search/query/paginated?query=TP53&page=1&rowCount=20',
    '/ContentService/citation/pathway/R-HSA-109581?dateAccessed=x',
    '/ContentService/citation/static/25348405',
    '/ContentService/citation/export?id=R-HSA-109581&ext=bib&isPathway=true&dateAccessed=x',
    '/ContentService/citation/export/R-HSA-109581?ext=bib',
    '/ContentService/citation/export/109581/',
    // The download page's citation, and interactors written out as a CSV.
    '/ContentService/citation/download',
    '/ContentService/download/result.csv',
    '/ContentService/download/result.csv/',
    '/ContentService/data/instance/R-HSA-141433/referrers',
    // The help-desk form (POST).
    '/ContentService/contact',
    // The PSICQUIC services the Pathway Browser can draw interactors from.
    '/ContentService/interactors/psicquic/resources',
    // Their interactors (spec 033) are node's on beta alone, which the nginx
    // spec's "the PSICQUIC queries, on beta alone" checks, the dev proxy's
    // routing included. So are the custom interactors' uploads and token
    // reads (spec 033 T026): its "the custom interactors, on beta alone".
    // The API description generated from the shared contract (spec 016, T028).
    '/ContentService/openapi.json',
    // A batch of objects by id (POST), and as a map.
    '/ContentService/data/query/ids',
    '/ContentService/data/query/ids/map',
    // One page of a schema class's objects, whole -- "models" is a class name there too.
    '/ContentService/data/schema/Pathway?page=1&offset=25',
    '/ContentService/data/schema/models',
    // One page of a reference class's objects.
    '/ContentService/data/schema/ReferenceMolecule/reference?page=1&offset=10',
    // Every disease, whole and as a DOID list.
    '/ContentService/data/diseases',
    '/ContentService/data/diseases/doid',
    // Spring matches a trailing slash, and so must the route once Java is gone.
    '/ContentService/data/instance/R-HSA-141433/referrers/',
  ]) {
    it(`sends ${url} to the content service`, async () => {
      await expectContentNode(url);
    });
  }

  // What no route of node's names: Java's once, node's catch-all since spec
  // 033 T027 (the general /ContentService entry), which answers it or
  // refuses it with Spring's 404. A named route that took one would be
  // matching too much.
  for (const other of [
    // Below an attribute: no mapping.
    '/ContentService/data/query/70486/displayName/x',
    '/ContentService/data/query/abridged/70486/displayName/x',
    '/ContentService/data/person/68285/firstname/x',
    // The search endpoints node does not serve yet.
    '/ContentService/search/query/x?query=apoptosis',
    '/ContentService/search/suggestions?query=apop',
    '/ContentService/search/suggest/x',
    '/ContentService/search/facet_query/x?query=TP53',
    '/ContentService/search/icon/R-ICO-013428/x',
    '/ContentService/search/overview/flag/x?query=KNTC1',
    '/ContentService/search/overview/x?query=KNTC1',
    // The retired Fireworks paths (24 Dec 2026): no route names them, so
    // node's catch-all answers its 404, with no redirect and no alias.
    '/ContentService/search/fireworks?query=KNTC1',
    '/ContentService/search/fireworks/flag?query=KNTC1&species=Mus%20musculus',
    '/ContentService/exporter/fireworks/9606.png?token=x',
    '/ContentService/exporter/fireworks/Homo_sapiens.svg',
    '/ContentService/search/pathways/of/227785/x',
    '/ContentService/citation/export/R-HSA-109581/x?ext=bib',
    // Below a download's file name: no mapping.
    '/ContentService/download/result.csv/x',
    '/ContentService/download',
    '/ContentService/data/instance/R-HSA-141433',
    '/ContentService/data/instance/R-HSA-141433/referrers/x',
    '/ContentService/search/diagram/R-HSA-68886/occurrences',
    // The interactor endpoints node does not serve.
    '/ContentService/interactors/static/molecule/P04637/summary/x',
    '/ContentService/interactors/static/molecules/pathways',
    '/ContentService/interactors/psicquic/molecules/IntAct/pathways',
    '/ContentService/interactors/psicquic/molecules/IntAct/details/x',
    '/ContentService/interactors/psicquic/molecule/MINT/details',
    '/ContentService/interactors/psicquic/resources/x',
    '/ContentService/interactors/upload/tuple/contentx',
    '/ContentService/interactors/upload/tuple/form/x',
    '/ContentService/interactors/upload/psicquic',
    '/ContentService/interactors/token',
    '/ContentService/interactors/token/T1/x',
    // Java's own description, and a near miss of node's.
    '/ContentService/v3/api-docs',
    '/ContentService/openapi.jsonx',
    '/ContentService/interactors/static/molecule/P04637/details.pdf',
    // Spring's own 404s: no species, or more after it.
    '/ContentService/data/orthology/R-HSA-69620/species/',
    '/ContentService/data/orthologies/ids/species/48892/x',
    // Only the ancestors of an event are ported.
    '/ContentService/data/event/R-HSA-5672965/ancestorsAndMore',
    '/ContentService/data/event/R-HSA-5672965/participatingPhysicalEntities',
    // Nothing below a species' events hierarchy.
    '/ContentService/data/eventsHierarchy/9606/x',
    // Only the lower-level pathways' own paths; no other is Java's either.
    '/ContentService/data/pathways/low/diagram/identifier/P04637',
    '/ContentService/data/pathways/low/entity/R-HSA-199420/allForms/x',
    // Nothing below a species' curated top-level pathways, and only the
    // database's three paths.
    '/ContentService/data/pathways/top/9606/curated/x',
    '/ContentService/data/database/infox',
    // Only a diagram's entities for an identifier.
    '/ContentService/data/diagram/R-HSA-446203/entities',
    // Only an event's Dataset, not a path below it.
    '/ContentService/data/discover/R-HSA-109581/x',
    // Only an identifier's reactions and pathways.
    '/ContentService/data/mapping/UniProt/P04637',
    '/ContentService/data/mapping/UniProt/P04637/pathways/x',
    // Only an identifier's reference entities and cross references.
    '/ContentService/references/mapping/P36897/xrefs/x',
    '/ContentService/references/other',
    // Only a pathway's contained events, not another path below it.
    '/ContentService/data/pathway/R-HSA-109606/containedEvents/stId/x',
    '/ContentService/data/pathway/R-HSA-109606',
    // Only a complex's subunits, and the complexes of an identifier.
    '/ContentService/data/complex/R-HSA-5672601',
    '/ContentService/data/complexes/UniProt',
    '/ContentService/data/complexes/UniProt/P00533/x',
    // Only the participants' own paths: Java has none below them.
    '/ContentService/data/participants/R-HSA-5672965/participatingPhysicalEntities/x',
    // Only these of an entity are ported: not a path below them.
    '/ContentService/data/entity/R-HSA-199420/componentOf/x',
    // Only the three trees under /detail. The direction paths no Java
    // controller maps stay with Java, whose 404 is an HTML page to a browser.
    '/ContentService/data/detail/R-HSA-199420/direction/OUTGOING',
    '/ContentService/data/detail/R-HSA-109581/direction/UNDIRECTED/relationships/hasEvent/displayName',
    '/ContentService/data/detail/R-HSA-199420/locationsInPWBAndMore',
    '/ContentService/data/detail/R-HSA-199420/getReverseGraph/x',
    '/ContentService/data/detail/R-HSA-109581/getSubGraphs',
    '/ContentService/data/detail/R-HSA-109581/direction/OUTGOING/relationships/hasEvent/displayName/x',
    '/ContentService/data/schema/Pathway/attributesAll',
    '/ContentService/data/schema/Pathway/referrals/x',
    '/ContentService/data/schema/Pathway/countAll',
    '/ContentService/data/schema/Pathway/minimal?page=1&offset=1',
    '/ContentService/data/schema/Pathway/count/x',
  ]) {
    it(`leaves ${other} to node's catch-all`, async () => {
      expect([other, await contextOf(other)]).toEqual([
        other,
        { context: '/ContentService', target: contentNode },
      ]);
    });
  }
});
