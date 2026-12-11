// @vitest-environment node
//
// deploy/release/Jenkinsfile (spec 035 T023), read for what must hold of it. A
// pipeline cannot run in this repository's CI, and Jenkins' declarative linter
// needs a Jenkins server (the job's own task, T030, runs it there), so this
// reads the file's structure:
//
//   - thin: every shell step runs a script of this repository, on one line, and
//     the file holds nothing else but parameters, credentials by id, stages,
//     emptying the run's own `release-run` folder (whatever replaces Jenkins
//     must empty it too),
//     `input` and archiving, and sends no mail;
//   - the job's parameters and credential ids are the contract's
//     (contracts/jenkins-job.md), and every id the file names is there;
//   - no host, address, key or path is written in it;
//   - the stages run in the contract's order, each server's steps under its lock.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const FILE = join(import.meta.dirname, 'Jenkinsfile');
const CONTRACT = join(ROOT, 'specs/035-release-pipeline/contracts/jenkins-job.md');

/** The stages' names, in the order the file has them, as each stage's body. */
function stages(text: string): { name: string; body: string }[] {
  const found: { name: string; body: string }[] = [];
  const opening = /^\s*stage\('([^']+)'\)\s*\{/gm;
  let match: RegExpExecArray | null;
  while ((match = opening.exec(text))) {
    let depth = 1;
    let end = opening.lastIndex;
    for (; end < text.length && depth > 0; end++) {
      if (text[end] === '{') depth++;
      else if (text[end] === '}') depth--;
    }
    found.push({ name: match[1] ?? '', body: text.slice(opening.lastIndex, end - 1) });
  }
  return found;
}

/** Each shell step's script, as written (single-quoted, so Groovy interpolates nothing). */
function shellSteps(text: string): string[] {
  return [...text.matchAll(/^\s*sh\s+(.*)$/gm)].map((match) => match[1] ?? '');
}

/** What a shell step may run: a script of this repository, or the release checks. */
const REPO_SCRIPT =
  /^'(?:[A-Z_]+="[^"']*" )*(?:deploy\/release\/[a-z-]+\.sh|node tools\/release-check\/[a-z-]+\.ts|npm run e2e:release)(?: (?:(?!\$\()[^'|;&`<>])*)?'$/;

/** What is wrong with a Jenkinsfile, in words; none when it is right. */
function problems(text: string, contract: string): string[] {
  const out: string[] = [];
  // Comments say what they like; the rules are for what runs.
  const code = text
    .split('\n')
    .filter((line) => !/^\s*\/\//.test(line))
    .join('\n');

  // Parameters: the contract's, by name and kind.
  const parameters = [
    ...code.matchAll(/\b(string|choice|booleanParam)\(\s*name: '([A-Z_]+)'/g),
  ].map((m) => `${m[1]} ${m[2]}`);
  // NEW_BASELINE comes with the load test (US4, deferred): a control that does
  // nothing until then is not offered.
  const wanted = ['string RELEASE', 'string COMMIT', 'choice ACTION'];
  if (parameters.join(', ') !== wanted.join(', '))
    out.push(`parameters ${parameters.join(', ')}, not ${wanted.join(', ')}`);
  const choices = /name: 'ACTION',\s*choices: \[([^\]]*)\]/.exec(code)?.[1];
  const actions = [...(choices ?? '').matchAll(/'([a-z-]+)'/g)].map((m) => m[1]);
  const wantedActions = [
    'release',
    'stage-production',
    'rollback-dev',
    'rollback-production',
    'cleanup-dev',
    'cleanup-production',
  ];
  if (actions.join(' ') !== wantedActions.join(' '))
    out.push(`ACTION's choices ${actions.join(' ')}, not ${wantedActions.join(' ')}`);

  // Credentials: by id, each one the contract lists.
  const listed = new Set([...contract.matchAll(/^\| `(release-[a-z0-9-]+)`/gm)].map((m) => m[1]));
  for (const [, id] of code.matchAll(/credentialsId: '([^']+)'/g)) {
    if (!listed.has(id)) out.push(`credential ${id} is not in contracts/jenkins-job.md`);
  }
  if (/credentialsId:\s*[^'\s]/.test(code)) out.push('a credential id that is not a literal');

  // Nothing of a server's: no address, host, user@host, bucket or absolute path.
  const literals = [...code.matchAll(/'([^'\n]*)'|"([^"\n]*)"/g)].map((m) => m[1] ?? m[2] ?? '');
  for (const literal of literals) {
    if (/\b\d{1,3}(\.\d{1,3}){3}\b/.test(literal)) out.push(`an address: ${literal}`);
    if (
      /\b[a-z0-9-]+(\.[a-z0-9-]+)*\.(org|com|net|io|uk|de|eu|dev|app|cloud|edu|ac|aws|internal|local|example)\b/i.test(
        literal
      )
    )
      out.push(`a host: ${literal}`);
    if (/s3:\/\/|\b[a-z_][a-z0-9_-]*@[a-z0-9.-]+/i.test(literal)) out.push(`a place: ${literal}`);
    if (/(^|[\s"'=])\/[a-z]/.test(literal)) out.push(`an absolute path: ${literal}`);
  }

  // Thin: every shell step a repository script, on one line.
  const steps = shellSteps(code);
  if (!steps.length) out.push('no shell step');
  for (const step of steps) {
    if (!REPO_SCRIPT.test(step))
      out.push(`a shell step that is not one repository script: ${step}`);
    const script = /(deploy\/release\/[a-z-]+\.sh|tools\/release-check\/[a-z-]+\.ts)/.exec(
      step
    )?.[1];
    if (script && !existsSync(join(ROOT, script))) out.push(`${script} does not exist`);
  }
  if (/\b(sh|bat|powershell)\s*\(/.test(code) || /\bsh\s+(""")|'''/.test(code))
    out.push('a shell step in another form than one quoted line');
  // Groovy that does work: loops, closures over data, files, HTTP.
  for (const word of [
    'for (',
    'while (',
    '.each',
    'readFile',
    'writeFile',
    'httpRequest',
    'new URL',
  ]) {
    if (code.includes(word)) out.push(`logic in the Jenkinsfile: ${word.trim()}`);
  }
  if (/\bload\s*\(?\s*['"]/.test(code)) out.push('logic in the Jenkinsfile: load');

  // Nothing else lets a failing step pass: one catchError (the external-link
  // report's, checked with its stage), and no other form.
  if ((code.match(/\bcatchError\b/g) ?? []).length > 1) out.push('more than one catchError');
  for (const [form, pattern] of [
    ['warnError', /\bwarnError\b/],
    ['try', /\btry\s*\{/],
    ['unstable', /\bunstable\s*\(/],
    ['returnStatus', /\breturnStatus\b/],
    ['|| true', /\|\|\s*true/],
    ['currentBuild', /\bcurrentBuild\b/],
    ['a failure handler', /\b(failure|unsuccessful|aborted)\s*\{/],
  ] as const) {
    if (pattern.test(code)) out.push(`a failure let through: ${form}`);
  }

  // The one folder it may empty is the run's own.
  const deletes = (code.match(/\bdeleteDir\(\)/g) ?? []).length;
  const ownFolder = (code.match(/dir\('release-run'\)\s*\{\s*deleteDir\(\)\s*\}/g) ?? []).length;
  if (deletes !== ownFolder) out.push('a folder emptied that is not release-run');

  // The job's own guards.
  if (!/options\s*\{[^}]*disableConcurrentBuilds\(\)/.test(code))
    out.push('no disableConcurrentBuilds()');
  // No mail (research R13): a run's result is on its Jenkins page.
  if (/\b(mail|emailext)\b/.test(code)) out.push('mail sent');
  if (!/archiveArtifacts/.test(code)) out.push('nothing archived');

  // The stages, in the contract's order (so far: Check, dev, dev checks).
  const order = stages(code).map((stage) => stage.name);
  const expected = ['Check', 'dev', 'dev checks'];
  if (order.join(', ') !== expected.join(', '))
    out.push(`stages ${order.join(', ')}, not ${expected.join(', ')}`);
  for (const stage of stages(code)) {
    const sends = [...stage.body.matchAll(/remote-step\.sh "\$RELEASE" ([a-z]+)/g)].map(
      (m) => m[1]
    );
    if (stage.name === 'Check') {
      const scripts = [...stage.body.matchAll(/deploy\/release\/([a-z-]+\.sh)/g)].map((m) => m[1]);
      if (scripts.join(' ') !== 'check-release.sh upload-files.sh')
        out.push(
          `Check runs ${scripts.join(' ') || 'nothing'}, not check-release.sh upload-files.sh`
        );
      if (sends.length) out.push('Check sends a step to a server');
    }
    if (stage.name === 'dev checks') {
      const modes = [
        ...stage.body.matchAll(/release-checks\.sh ([a-z-]+) "\$RELEASE" "\$COMMIT"/g),
      ].map((m) => m[1]);
      if (modes.join(' ') !== 'smoke suite external-links')
        out.push(`dev checks run ${modes.join(' ') || 'nothing'}, not smoke suite external-links`);
      if (!/credentialsId: 'release-dev-site'/.test(stage.body))
        out.push("dev checks are not of dev's site");
      if (/release-production/.test(stage.body)) out.push('dev checks name production');
      if (sends.length) out.push('dev checks send a step to a server');
      // The gate: smoke and the suite outside any catchError; the external-link
      // report alone inside one that marks the run unstable, never failed.
      const caught = [...stage.body.matchAll(/catchError\(([^)]*)\)\s*\{([^}]*)\}/g)];
      const lenient = caught.map((m) => m[2] ?? '').join('\n');
      for (const gating of ['smoke', 'suite']) {
        if (lenient.includes(`release-checks.sh ${gating} `))
          out.push(`dev checks' ${gating} cannot fail the run`);
      }
      if (!lenient.includes('release-checks.sh external-links '))
        out.push('the external-link report can fail the run');
      for (const [, settings = ''] of caught) {
        if (
          !/buildResult: 'UNSTABLE'/.test(settings) ||
          !/stageResult: 'UNSTABLE'/.test(settings) ||
          !/catchInterruptions: false/.test(settings)
        )
          out.push(`a catchError that is not unstable at worst: ${settings}`);
      }
    }
    if (stage.name === 'dev') {
      if (sends.join(' ') !== 'check stage switch')
        out.push(`dev sends ${sends.join(' ') || 'nothing'}, not check stage switch`);
      if (!/lock\(resource: 'release-dev'\)/.test(stage.body))
        out.push('dev is not under its lock');
      if (!/credentialsId: 'release-dev-ssh'/.test(stage.body))
        out.push("dev's steps are not sent to dev");
      if (/release-production/.test(stage.body)) out.push('dev names production');
    }
  }
  return out;
}

const jenkinsfile = readFileSync(FILE, 'utf8');
const contract = readFileSync(CONTRACT, 'utf8');

describe('deploy/release/Jenkinsfile', () => {
  it('is thin, names what the contract does, and runs its stages in order', () => {
    expect(problems(jenkinsfile, contract)).toEqual([]);
  });
});

describe('the check itself', () => {
  const swap = (from: string, to: string) => {
    expect(jenkinsfile).toContain(from);
    return jenkinsfile.replace(from, to);
  };
  const dev = /\n {4}stage\('dev'\) \{[\s\S]*?\n {4}\}\n/.exec(jenkinsfile)?.[0] ?? '';

  it('finds the dev stage to move', () => {
    expect(dev).toContain("lock(resource: 'release-dev')");
  });

  it('refuses the dev stage before Check', () => {
    const moved = jenkinsfile.replace(dev, '\n').replace('  stages {\n', `  stages {${dev}`);
    expect(problems(moved, contract)).toContain(
      'stages dev, Check, dev checks, not Check, dev, dev checks'
    );
  });

  it('refuses a host, an address, a user at a host and a bucket', () => {
    const planted = swap(
      'sh \'deploy/release/remote-step.sh "$RELEASE" check\'',
      "sh 'ssh deploy@203.0.113.7 \"$RELEASE check\"'\n            sh 'aws s3 ls s3://bucket/x'\n            sh 'curl https://dev.example/'"
    );
    const found = problems(planted, contract);
    expect(found.some((p) => p.startsWith('an address:'))).toBe(true);
    expect(found.some((p) => p.startsWith('a host:'))).toBe(true);
    expect(found.some((p) => p.startsWith('a place:'))).toBe(true);
  });

  it('refuses a shell step that is not a repository script', () => {
    const planted = swap(
      'sh \'deploy/release/remote-step.sh "$RELEASE" stage\'',
      'sh \'deploy/release/remote-step.sh "$RELEASE" stage && rm -rf release-run\''
    );
    expect(problems(planted, contract)).toContain(
      `a shell step that is not one repository script: 'deploy/release/remote-step.sh "$RELEASE" stage && rm -rf release-run'`
    );
    const substituted = swap(
      'sh \'deploy/release/remote-step.sh "$RELEASE" stage\'',
      'sh \'deploy/release/remote-step.sh "$RELEASE" $(curl -s x)\''
    );
    expect(
      problems(substituted, contract).some((p) =>
        p.startsWith('a shell step that is not one repository script')
      )
    ).toBe(true);
    const block = swap(
      'sh \'deploy/release/remote-step.sh "$RELEASE" stage\'',
      "sh '''\n  echo hi\n'''"
    );
    expect(problems(block, contract)).toContain(
      'a shell step in another form than one quoted line'
    );
    const missing = swap('deploy/release/check-release.sh', 'deploy/release/no-such.sh');
    expect(problems(missing, contract)).toContain('deploy/release/no-such.sh does not exist');
  });

  it('refuses a credential the contract does not list, and a parameter too many', () => {
    const planted = swap("credentialsId: 'release-dev-ssh'", "credentialsId: 'release-dev-root'");
    expect(problems(planted, contract)).toContain(
      'credential release-dev-root is not in contracts/jenkins-job.md'
    );
    const extra = swap(
      "choice(\n      name: 'ACTION'",
      "string(name: 'HOST', defaultValue: ''),\n    choice(\n      name: 'ACTION'"
    );
    expect(problems(extra, contract).some((p) => p.startsWith('parameters '))).toBe(true);
  });

  it('refuses the external-link report in the gating invocation, or the suite caught', () => {
    const external =
      '          catchError(buildResult: \'UNSTABLE\', stageResult: \'UNSTABLE\', catchInterruptions: false) {\n            sh \'WORK="$WORKSPACE/release-run/dev" deploy/release/release-checks.sh external-links "$RELEASE" "$COMMIT"\'\n          }\n';
    const gating = swap(
      external,
      '          sh \'WORK="$WORKSPACE/release-run/dev" deploy/release/release-checks.sh external-links "$RELEASE" "$COMMIT"\'\n'
    );
    expect(problems(gating, contract)).toContain('the external-link report can fail the run');
    const suiteCaught = swap(
      '          sh \'WORK="$WORKSPACE/release-run/dev" deploy/release/release-checks.sh suite "$RELEASE" "$COMMIT"\'\n',
      '          catchError(buildResult: \'UNSTABLE\', stageResult: \'UNSTABLE\', catchInterruptions: false) {\n            sh \'WORK="$WORKSPACE/release-run/dev" deploy/release/release-checks.sh suite "$RELEASE" "$COMMIT"\'\n          }\n'
    );
    expect(problems(suiteCaught, contract)).toContain("dev checks' suite cannot fail the run");
    const interrupted = swap(', catchInterruptions: false)', ')');
    expect(
      problems(interrupted, contract).some((p) => p.startsWith('a catchError that is not unstable'))
    ).toBe(true);
    const warned = swap(
      '          sh \'WORK="$WORKSPACE/release-run/dev" deploy/release/release-checks.sh smoke "$RELEASE" "$COMMIT"\'\n',
      '          warnError(\'smoke\') {\n            sh \'WORK="$WORKSPACE/release-run/dev" deploy/release/release-checks.sh smoke "$RELEASE" "$COMMIT"\'\n          }\n'
    );
    expect(problems(warned, contract)).toContain('a failure let through: warnError');
    const smoke =
      '          sh \'WORK="$WORKSPACE/release-run/dev" deploy/release/release-checks.sh smoke "$RELEASE" "$COMMIT"\'\n';
    for (const [form, wrapped] of [
      ['try', `          script { try {\n  ${smoke}          } catch (e) {} }\n`],
      ['unstable', `${smoke}          script { unstable('x') }\n`],
      ['currentBuild', `${smoke}          script { currentBuild.result = 'SUCCESS' }\n`],
    ] as const) {
      expect(problems(swap(smoke, wrapped), contract), form).toContain(
        `a failure let through: ${form}`
      );
    }
    const twice = swap(
      '    always {\n',
      "    always {\n      catchError(buildResult: 'UNSTABLE', stageResult: 'UNSTABLE', catchInterruptions: false) {}\n"
    );
    expect(problems(twice, contract)).toContain('more than one catchError');
    const handler = swap('    always {\n', '    failure {\n      echo "x"\n    }\n    always {\n');
    expect(problems(handler, contract)).toContain('a failure let through: a failure handler');
    const failing = swap(
      "catchError(buildResult: 'UNSTABLE', stageResult: 'UNSTABLE', catchInterruptions: false)",
      "catchError(buildResult: 'FAILURE', stageResult: 'UNSTABLE', catchInterruptions: false)"
    );
    expect(
      problems(failing, contract).some((p) => p.startsWith('a catchError that is not unstable'))
    ).toBe(true);
  });

  it("refuses emptying any folder but the run's own", () => {
    const elsewhere = swap("dir('release-run') { deleteDir() }", "dir('..') { deleteDir() }");
    expect(problems(elsewhere, contract)).toContain('a folder emptied that is not release-run');
  });

  it('refuses dev without its lock, and Groovy doing the work', () => {
    const unlocked = swap("lock(resource: 'release-dev')", "lock(resource: 'release')");
    expect(problems(unlocked, contract)).toContain('dev is not under its lock');
    const logic = swap(
      "    stage('dev') {",
      "    stage('dev') {\n      // x\n      when { expression { readFile('x') } }"
    );
    expect(problems(logic, contract)).toContain('logic in the Jenkinsfile: readFile');
  });
});
