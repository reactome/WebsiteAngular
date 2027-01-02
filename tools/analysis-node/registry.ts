/**
 * The registry (spec 040 T029, as content-node's): the families' endpoint
 * lists assembled in the order requests are matched in
 * (fixtures/route-order.json). The server imports this and never a family.
 */
import type { Endpoint } from './endpoint.ts';
import { databaseEndpoints } from './database-endpoints.ts';
import { downloadEndpoints } from './download-endpoints.ts';
import { identifiersEndpoints } from './identifiers-endpoints.ts';
import { importEndpoints } from './import-endpoints.ts';
import { mappingEndpoints } from './mapping-endpoints.ts';
import { speciesEndpoints } from './species-endpoints.ts';
import { tokenEndpoints } from './token-endpoints.ts';

export const endpoints: Endpoint[] = [
  ...databaseEndpoints,
  ...identifiersEndpoints,
  ...mappingEndpoints,
  ...importEndpoints,
  ...speciesEndpoints,
  ...tokenEndpoints,
  ...downloadEndpoints,
];
