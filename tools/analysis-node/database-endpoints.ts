/**
 * The `database` family (spec 040 T029, contracts/operations.md 1 and 2):
 * what Java's DatabaseController answers from analysis.bin's DatabaseInfo,
 * as text. The version is the release (the exporter writes DatabaseInfo's
 * version as the header's `release`); the name, which the header does not
 * carry, is a setting (settings.ts).
 */
import { text } from './answers.ts';
import type { Endpoint } from './endpoint.ts';
import { settings } from './settings.ts';

const TEXT = ['text', 'plain'] as const;

export const databaseEndpoints: Endpoint[] = [
  {
    path: '/AnalysisService/database/name',
    produces: TEXT,
    handler: () => text(settings.databaseName()),
  },
  {
    path: '/AnalysisService/database/version',
    produces: TEXT,
    // Java's `"" + version`: the Integer's decimal digits.
    handler: (_request, { data }) => text(String(data.header.release)),
  },
];
