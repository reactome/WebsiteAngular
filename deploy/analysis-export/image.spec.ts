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

  // The two Dockerfiles fetch, build and guard alike, each a copy (a Dockerfile
  // cannot share a function): fetched by the same function, Maven run with the
  // same arguments, and every snapshot the image carries the one built here,
  // never one a repository resolved, which leaves a timestamped jar beside it.
  // Seen failing (the periodic review of 25 Dec 2026): the exporter's build had
  // no timestamped-jar guard.
  it('fetches, runs Maven and guards its snapshots as the service image does', () => {
    const fetchOf = (text: string) => /^ {4}fetch\(\) \{ \\\n[\s\S]*?^ {4}\}; \\$/m.exec(text)?.[0];
    expect(fetchOf(dockerfile)).toBeDefined();
    expect(fetchOf(dockerfile)).toBe(fetchOf(service));
    const mavenOf = (text: string) => /^ENV MAVEN_ARGS=.*$/m.exec(text)?.[0];
    expect(mavenOf(dockerfile)).toBeDefined();
    expect(mavenOf(dockerfile)).toBe(mavenOf(service));
    const guard = "-regextype posix-extended -regex '.*-[0-9]{8}\\.[0-9]{6}-[0-9]+\\.jar' | grep .";
    expect(service).toContain(guard);
    expect(build).toContain(guard);
    for (const snapshot of [
      '$m2/graph/graph-core/3.0.0-SNAPSHOT',
      '$m2/tools/analysis-core/3.6.0-SNAPSHOT',
    ])
      expect(build).toMatch(new RegExp(`if find [^\\n]*\\${snapshot.slice(1)}`));
  });

  // `set -e` (and a RUN's own `sh -c`) never stops on a command whose status is
  // inverted with `!`: `! find … | grep .` mid-RUN fails nothing, whatever it
  // finds. Only a RUN's last command decides its exit, so a negated check
  // anywhere else is a guard that cannot fail. Seen failing (the periodic review
  // of 25 Dec 2026): the service image's timestamped-jar guard, mid-RUN.
  it.each([
    ['deploy/analysis-export/Dockerfile', dockerfile],
    ['deploy/analysis/Dockerfile', service],
  ])('%s: no negated check that cannot fail its RUN', (_file, text) => {
    const runs = text
      .replace(/\\\n/g, ' ')
      .split('\n')
      .filter((line) => line.startsWith('RUN '));
    expect(runs.length).toBeGreaterThan(0);
    for (const run of runs) {
      const commands = run.split(/;\s|&&|\|\|/).map((command) => command.trim());
      const negated = commands.slice(0, -1).filter((command) => command.startsWith('!'));
      expect(negated, run.slice(0, 60)).toEqual([]);
    }
  });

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
