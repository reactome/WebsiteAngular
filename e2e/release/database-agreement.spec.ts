import type { DBInfo } from '../../projects/contract/graph-core.ts';
import type { Ref } from '../../projects/contract/graph.ts';
import { test, expect, servedRelease } from '../support/release-guard';

/**
 * The content service and the analysis service read the same release
 * (spec 035, research R2).
 *
 * The analysis service reads its release from its own data file, so it can be
 * left on the previous release while the graph, and everything that reads it,
 * moves on: the site would then analyse against last release's pathways under
 * this release's pages. The old release document compared the two services'
 * checksums; only the content service reports one, so the two are compared by
 * the database's name and release number, which both report.
 *
 * That they agree, not that the release is the new one: this suite is not told
 * which release is meant. The pipeline's smoke tests are
 * (`tools/release-check/smoke.ts`), and fail when the content service serves
 * another.
 */

/** The two fields of the content service's database information this compares. */
type DatabaseInfo = Required<Pick<DBInfo<Ref>, 'name' | 'version'>>;

function isDatabaseInfo(value: unknown): value is DatabaseInfo {
  if (typeof value !== 'object' || value === null) return false;
  const { name, version } = value as Record<string, unknown>;
  // A name, not an empty one: two services both answering nothing agree.
  return typeof name === 'string' && name !== '' && typeof version === 'number';
}

test.describe('The database', { tag: '@middle' }, () => {
  test('the content service and the analysis service are on the same release', async ({
    request,
  }) => {
    const release = await servedRelease(request);

    const infoAnswer = await request.get('/ContentService/data/database/info');
    expect(infoAnswer.ok(), 'the content service described its database').toBe(true);
    const info: unknown = await infoAnswer.json();
    if (!isDatabaseInfo(info)) {
      throw new Error(
        `the content service's database information has no name and version: ${JSON.stringify(info).slice(0, 200)}`
      );
    }
    // The content service's two answers are one database: its information is
    // the release it says it serves.
    expect(String(info.version), "the content service's database information").toBe(release);

    const analysis = async (what: 'name' | 'version') => {
      const answer = await request.get(`/AnalysisService/database/${what}`);
      const text = (await answer.text()).trim();
      expect(
        answer.ok(),
        `the analysis service's database ${what}: ${answer.status()} ${text.slice(0, 120)}`
      ).toBe(true);
      return text;
    };
    // Against Java the name is analysis.bin's, from the graph it was built
    // from. Against the Node AnalysisService (spec 040 T029) it is a setting,
    // ANALYSIS_DATABASE_NAME, as its data file's header carries no name: there
    // the name compared is configuration, not data, and only the version
    // speaks for the release. A name in the header is a candidate for the
    // format's next version (contracts/data-file.md).
    const analysisName = await analysis('name');
    const analysisVersion = await analysis('version');

    expect(
      { name: analysisName, version: analysisVersion },
      `the analysis service reads the database the content service does (${info.name} ${info.version})`
    ).toEqual({ name: info.name, version: String(info.version) });
  });
});
