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
  });

  // The guards, each where it can fail the build: in the RUN that checks the
  // built jars (`cmp`), after every Maven build, each folder it searches made to
  // exist first (a find of a missing folder prints nothing, so the guard would
  // pass), and refusing with exit 1. It looks for timestamped .jar files alone.
  // Seen failing (the review of #1534), each a mutant of a kept copy: `exit 1`
  // dropped from either guard; the service's analysis-report folder left out;
  // the guard moved to an earlier RUN; the folder check removed; the service's
  // Aspose check deleted, or its `exit 1` dropped.
  const runsOf = (text: string) =>
    text
      .replace(/\\\n/g, ' ')
      .split('\n')
      .filter((line) => line.startsWith('RUN '));
  const M2 = '$m2/graph/graph-core/3.0.0-SNAPSHOT $m2/tools/analysis-core/3.6.0-SNAPSHOT';
  it.each([
    ['deploy/analysis-export/Dockerfile', dockerfile, M2],
    ['deploy/analysis/Dockerfile', service, `${M2} $m2/tools/analysis-report/1.4.0-SNAPSHOT`],
  ])('%s: refuses a snapshot a repository resolved, after the builds', (_file, text, dirs) => {
    const runs = runsOf(text);
    const at = runs.findIndex((run) => run.includes(`if find ${dirs} `));
    expect(at).toBeGreaterThan(-1);
    const run = runs[at] ?? '';
    // Every Maven build before it, and the jars compared in the same RUN.
    expect(runs.slice(at + 1).some((later) => /\bmvn /.test(later))).toBe(false);
    expect(run).toMatch(/\bcmp \S+-SNAPSHOT\.jar /);
    const squeezed = run.replace(/\s+/g, ' ');
    expect(squeezed).toContain(
      `for dir in ${dirs}; do [ -d "$dir" ] || { echo "$dir: not installed here" >&2; exit 1; }; done; if find ${dirs} `
    );
    expect(squeezed).toContain(
      "-regextype posix-extended -regex '.*-[0-9]{8}\\.[0-9]{6}-[0-9]+\\.jar' | grep .; then echo 'a snapshot above was resolved from a repository' >&2; exit 1; fi;"
    );
  });

  it('deploy/analysis/Dockerfile: refuses a WAR that still holds Aspose.Slides', () => {
    const run = runsOf(service).find((line) => line.includes('rm WEB-INF/lib/aspose-slides-*.jar'));
    expect(run?.replace(/\s+/g, ' ')).toMatch(
      /rm WEB-INF\/lib\/aspose-slides-\*\.jar; .*if ls WEB-INF\/lib \| grep -i aspose; then echo [^;]+>&2; exit 1; fi$/
    );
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

  // The flat file's header names the analysis-core commit (Flat.java refuses
  // to write without it): the one the image was built at.
  it('gives its flat mode the analysis-core commit it was built at', () => {
    expect(runtime).toMatch(/^ENV ANALYSIS_CORE_COMMIT=\$ANALYSIS_CORE_COMMIT$/m);
  });
});
