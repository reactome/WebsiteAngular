/**
 * Where the Analysis Service serves a result's pathways as CSV: the Download
 * tab's "CSV Result", and the phone's share sheet's "Download results (CSV)"
 * (spec 034, FR-031), one address for both. The resource is the one the
 * results are shown for, TOTAL when none is chosen. The token goes in as the
 * service gave it.
 */
export function pathwayCsvUrl(
  analysisService: string,
  token: string | undefined,
  resource: string | null
): string {
  return `${analysisService}/download/${token ?? ''}/pathways/${resource ?? 'TOTAL'}/result.csv`;
}
