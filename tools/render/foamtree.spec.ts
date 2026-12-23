// @vitest-environment node
//
// The licensed FoamTree build for the render page's overview. The file here
// is a stand-in: the licensed build is never in this repository.
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  LICENSED_FOAMTREE,
  answerLicensed,
  isLicensedFoamTree,
  licensedBuild,
  licensedFile,
  type FoamTreeRoute,
} from './foamtree.ts';

const FAKE = 'export class FoamTree {}\n';
let root: string;
let file: string;
beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'render-foamtree-'));
  file = path.join(root, 'foamtree.js');
  await writeFile(file, FAKE);
});
afterAll(() => rm(root, { recursive: true, force: true }));

/** A route's stand-in: what it was answered with. */
function route(fails = false) {
  const answers: Parameters<FoamTreeRoute['fulfill']>[0][] = [];
  const stand: FoamTreeRoute = {
    fulfill: async (answer) => {
      if (fails) throw new Error('Target page, context or browser has been closed');
      answers.push(answer);
    },
  };
  return { stand, answers };
}

describe('the ask for the licensed FoamTree', () => {
  it('is the address the site asks at', async () => {
    const site = await readFile(
      path.join(__dirname, '../../projects/pathway-browser/src/app/reacfoam/foamtree-build.ts'),
      'utf8'
    );
    expect(site).toContain(`export const LICENSED_FOAMTREE = '${LICENSED_FOAMTREE}';`);
  });

  it("is that path on the page's own site, and nothing else", () => {
    const matches = isLicensedFoamTree('http://host.docker.internal:4200/');
    expect(matches(new URL('http://host.docker.internal:4200/reacfoam/foamtree-licensed.js'))).toBe(
      true
    );
    expect(
      matches(new URL('http://host.docker.internal:4200/reacfoam/foamtree-licensed.js?v=2'))
    ).toBe(true);
    expect(matches(new URL('https://elsewhere.example/reacfoam/foamtree-licensed.js'))).toBe(false);
    expect(matches(new URL('http://host.docker.internal:4200/reacfoam/foamtree.js'))).toBe(false);
    expect(matches(new URL('http://host.docker.internal:4200/PathwayBrowser/render'))).toBe(false);
  });
});

describe('the answer from the file', () => {
  it('is the file, as a script the page can import', async () => {
    const { stand, answers } = route();
    await answerLicensed(file, stand);
    expect(answers).toMatchObject([{ status: 200, contentType: 'text/javascript; charset=utf-8' }]);
    expect(String(answers[0]?.body)).toBe(FAKE);
  });

  it('is a 404 when the file has gone, as nginx answers: the page draws the public build', async () => {
    const { stand, answers } = route();
    await answerLicensed(path.join(root, 'gone.js'), stand);
    expect(answers).toMatchObject([{ status: 404 }]);
  });

  it('never rejects when the page has gone, which would end the service', async () => {
    await expect(answerLicensed(file, route(true).stand)).resolves.toBeUndefined();
  });
});

describe('the file to answer from', () => {
  it('is the one named, when it is there', () => {
    expect(licensedFile(file)).toBe(file);
  });

  it('is none when none is named, or nothing is there: a server without a licence', () => {
    expect(licensedFile(undefined)).toBeUndefined();
    expect(licensedFile('')).toBeUndefined();
    expect(licensedFile(path.join(root, 'missing.js'))).toBeUndefined();
    expect(licensedFile(path.join(root, 'missing', 'foamtree.js'))).toBeUndefined();
    expect(licensedFile(root)).toBeUndefined();
  });

  // Root reads any file, so the case cannot be made there.
  it.skipIf(process.getuid?.() === 0)(
    'is none when the file is there but this process cannot read it: nginx may, the service not',
    async () => {
      const unreadable = path.join(root, 'unreadable.js');
      await writeFile(unreadable, FAKE);
      await chmod(unreadable, 0o000);
      expect(licensedFile(unreadable)).toBeUndefined();
    }
  );
});

describe('the build to draw with', () => {
  it('is the file and a short digest of its bytes, the same for the same bytes', async () => {
    const copy = path.join(root, 'copy.js');
    const other = path.join(root, 'other.js');
    await writeFile(copy, FAKE);
    await writeFile(other, 'export class FoamTree { version = 2 }\n');
    const build = licensedBuild(file);
    expect(build?.file).toBe(file);
    expect(build?.digest).toMatch(/^[0-9a-f]{16}$/);
    expect(licensedBuild(copy)?.digest).toBe(build?.digest);
    expect(licensedBuild(other)?.digest).not.toBe(build?.digest);
  });

  it('is none where there is no file to use', () => {
    expect(licensedBuild(undefined)).toBeUndefined();
    expect(licensedBuild(path.join(root, 'missing.js'))).toBeUndefined();
  });
});
