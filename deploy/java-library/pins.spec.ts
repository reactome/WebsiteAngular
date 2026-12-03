import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The library service takes every Reactome library from Maven Central, at the
 * release its pom.xml names, and deploy/java/PINS.md says which release and
 * why. The two are kept by hand, so they can drift: an image built on a
 * release nobody verified, while the table still names the verified one. Each
 * version the pom names must be the table's, and the image must build nothing
 * from source and name no repository but Central.
 */
const dockerfile = readFileSync(join(__dirname, 'Dockerfile'), 'utf8');
const pom = readFileSync(join(__dirname, 'pom.xml'), 'utf8');
const pins = readFileSync(join(__dirname, '../java/PINS.md'), 'utf8');

/** The pom's version of each library: a property, or the parent's. */
function pomVersions(text: string): Record<string, string | undefined> {
  const property = (name: string) =>
    [...text.matchAll(new RegExp(`<${name}>([^<]*)</${name}>`, 'g'))].map((m) => m[1]);
  const one = (found: (string | undefined)[]) => (found.length === 1 ? found[0] : undefined);
  const parent = /<parent>[\s\S]*?<version>([^<]*)<\/version>[\s\S]*?<\/parent>/.exec(text)?.[1];
  return {
    'reactome-parent': parent,
    'graph-core': one(property('graph-core.version')),
    'sbml-exporter': one(property('sbml-exporter-lib.version')),
    BioPAX3Exporter: one(property('biopax3-exporter-lib.version')),
  };
}

/** Each repository's artifact, as PINS.md's first cell names it. */
const ARTIFACTS: Record<string, string> = {
  'reactome-parent': 'reactome-parent',
  'graph-core': 'graph-core',
  'sbml-exporter': 'sbml-exporter-lib',
  BioPAX3Exporter: 'biopax3-exporter-lib',
};

/** The PINS.md row's version for a repository, when the row names its artifact. */
function pinnedVersion(table: string, repository: string) {
  const row = table.split('\n').find((line) => line.includes(`\`reactome/${repository}\``));
  const [, artifact, version] = row?.match(/^\| (\S+) (\S+)/) ?? [];
  return artifact === ARTIFACTS[repository] ? version : undefined;
}

describe('the library service pins', () => {
  const versions = pomVersions(pom);

  for (const [repository, version] of Object.entries(versions)) {
    it(`takes ${repository} at PINS.md's release`, () => {
      expect(version, `pom.xml names no single version of ${repository}`).toBeDefined();
      expect(version).not.toMatch(/SNAPSHOT/);
      expect(version).toBe(pinnedVersion(pins, repository));
    });
  }

  it('builds no library from source', () => {
    expect(dockerfile).not.toMatch(
      /codeload\.github\.com|github\.com\/reactome|git clone|_COMMIT=|mvn[^\n]* install/
    );
  });

  it('names no repository but Maven Central', () => {
    expect(pom).not.toMatch(/<(plugin)?[rR]epositor(y|ies)>|ebi\.ac\.uk/);
  });

  it('catches a pom whose version is not the table', () => {
    const drifted = pom.replace(/(<graph-core\.version>)[^<]*/, '$13.0.0');
    expect(pomVersions(drifted)['graph-core']).toBe('3.0.0');
    expect(pinnedVersion(pins, 'graph-core')).not.toBe('3.0.0');
  });
});
