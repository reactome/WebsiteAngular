// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The analysis exporter's image (spec 040 T007): built from the commits that
 * wrote the release's analysis.bin, which are today's Java AnalysisService's
 * (deploy/analysis/Dockerfile, whose defaults compose.spec.ts holds to
 * deploy/java/PINS.md), each fetched and labelled, and run as no one.
 */
const ROOT = join(__dirname, '../..');
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');
const dockerfile = read('deploy/analysis-export/Dockerfile');
const service = read('deploy/analysis/Dockerfile');
const COMMITS = {
  REACTOME_PARENT_COMMIT: 'reactome-parent',
  GRAPH_CORE_COMMIT: 'graph-core',
  ANALYSIS_CORE_COMMIT: 'analysis-core',
} as const;

describe('the analysis exporter image', () => {
  const [global = '', build = '', runtime = ''] = dockerfile.split(/^FROM /m);

  it.each(Object.entries(COMMITS))(
    '%s: the Java AnalysisService’s commit by default, fetched and labelled',
    (arg, repository) => {
      const commit = new RegExp(`^ARG ${arg}=([0-9a-f]{40})$`, 'm');
      expect(commit.exec(global)?.[1]).toBeDefined();
      expect(commit.exec(global)?.[1]).toBe(commit.exec(service)?.[1]);
      expect(build).toMatch(new RegExp(`^ARG ${arg}$`, 'm'));
      expect(build).toMatch(new RegExp(`fetch ${repository} "\\$${arg}";`));
      expect(runtime).toMatch(new RegExp(`^ARG ${arg}$`, 'm'));
      expect(runtime).toMatch(
        new RegExp(`org\\.reactome\\.analysis\\.${repository}=\\$${arg}(?: \\\\)?$`, 'm')
      );
    }
  );

  it('runs its tests in the build, and runs as no one', () => {
    // The whole RUN that packages it, continuation lines joined: no way of
    // skipping its tests anywhere in it.
    const packaging = build
      .replace(/\\\n/g, ' ')
      .split('\n')
      .filter((line) => /mvn -f analysis-export\/pom\.xml package /.test(line));
    expect(packaging).toHaveLength(1);
    expect(packaging[0]).not.toMatch(/-D(?:skipTests|maven\.test\.skip|skipITs|surefire\.skip)\b/);
    expect(runtime).toMatch(/^USER nobody$/m);
  });
});
