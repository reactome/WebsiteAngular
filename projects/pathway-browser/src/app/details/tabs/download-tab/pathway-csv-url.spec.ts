import { describe, expect, it } from 'vitest';
import { pathwayCsvUrl } from './pathway-csv-url';

describe("a result's pathways as CSV", () => {
  it('is the token and the resource, the token as the service gave it', () => {
    expect(pathwayCsvUrl('/AnalysisService', 'abc%3D', 'TOTAL')).toBe(
      '/AnalysisService/download/abc%3D/pathways/TOTAL/result.csv'
    );
  });

  it('is of TOTAL when no resource is chosen', () => {
    expect(pathwayCsvUrl('/AnalysisService', 'T', null)).toBe(
      '/AnalysisService/download/T/pathways/TOTAL/result.csv'
    );
  });
});
