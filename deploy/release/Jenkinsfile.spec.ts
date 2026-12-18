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
//   - the stages run in the contract's order, each server's steps under its lock;
//   - production only past the approval (T041): every stage touching it inside the
//     Approval stage, after the question, which the approvers' group alone may
//     answer, for 72 hours;
//   - production's stages (T042): its steps under its lock; its smoke tests rolling
//     it back by themselves, its release checks failing leaving the answer to an
//     approver, never rolled back unasked; the finish printed;
//   - ACTION (T043): each top-level stage runs for the actions its `when` names, so
//     each action sends what the contract says and nothing else (`sendsFor`).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const FILE = join(import.meta.dirname, 'Jenkinsfile');
const CONTRACT = join(ROOT, 'specs/035-release-pipeline/contracts/jenkins-job.md');

/** The stages, in the order the file has them (nested ones too): name, body, and where. */
function stages(text: string): { name: string; body: string; start: number; end: number }[] {
  const found: { name: string; body: string; start: number; end: number }[] = [];
  const opening = /^\s*stage\('([^']+)'\)\s*\{/gm;
  let match: RegExpExecArray | null;
  while ((match = opening.exec(text))) {
    let depth = 1;
    let end = opening.lastIndex;
    for (; end < text.length && depth > 0; end++) {
      if (text[end] === '{') depth++;
      else if (text[end] === '}') depth--;
    }
    found.push({
      name: match[1] ?? '',
      body: text.slice(opening.lastIndex, end - 1),
      start: match.index,
      end,
    });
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

  // Parameters: the contract's, by name and kind, in the job's parameters block (a
  // question's own parameters are its answer, not the job's).
  const block = /\n {2}parameters \{([\s\S]*?)\n {2}\}/.exec(code)?.[1] ?? '';
  const parameters = [
    ...block.matchAll(/\b(string|choice|booleanParam)\(\s*name: '([A-Z_]+)'/g),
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

  // Nothing else lets a failing step pass: catchError only around an external-link
  // report (unstable at worst) or production's release checks (failed, the answer
  // then an approver's), and no other form.
  const catches = [...code.matchAll(/\bcatchError\(([^)]*)\)\s*\{([^}]*)\}/g)];
  if (catches.length !== (code.match(/\bcatchError\b/g) ?? []).length)
    out.push('a catchError of another form');
  const UNSTABLE = "buildResult: 'UNSTABLE', stageResult: 'UNSTABLE', catchInterruptions: false";
  const FAILED = "buildResult: 'FAILURE', stageResult: 'FAILURE', catchInterruptions: false";
  for (const [, settings = '', body = ''] of catches) {
    const only = shellSteps(body);
    const one = only.length === 1 ? (only[0] ?? '') : '';
    if (/release-checks\.sh external-links /.test(one)) {
      if (settings !== UNSTABLE)
        out.push(`a catchError that is not unstable at worst: ${settings}`);
    } else if (/release-run\/production" deploy\/release\/release-checks\.sh suite /.test(one)) {
      if (settings !== FAILED) out.push(`production's release checks caught as ${settings}`);
    } else out.push(`a catchError around something else: ${body.trim()}`);
  }
  // currentBuild once: the condition on which an approver is asked to keep or roll
  // back, which reads the result and never sets it.
  const decided = /when \{\s*expression \{ currentBuild\.currentResult == 'FAILURE' \}\s*\}/;
  const unread = code.replace(decided, '');
  // A script block once: the approver's answer, taken from the question.
  const scripts = [...code.matchAll(/\bscript\s*\{([\s\S]*?)\n\s*\}\n/g)];
  if (
    scripts.length > 1 ||
    (scripts[0] && !/^\s*env\.DECISION = input\(/.test(scripts[0][1] ?? ''))
  )
    out.push('a script block that is not the answer to keep or roll back');
  for (const [form, pattern] of [
    ['warnError', /\bwarnError\b/],
    ['try', /\btry\s*\{/],
    ['unstable', /\bunstable\s*\(/],
    ['returnStatus', /\breturnStatus\b/],
    ['|| true', /\|\|\s*true/],
    ['currentBuild', /\bcurrentBuild\b/],
    ['a failure handler', /\b(failure|unsuccessful|aborted)\s*\{/],
  ] as const) {
    if (pattern.test(unread)) out.push(`a failure let through: ${form}`);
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
  // The packed release files are gigabytes, already in S3: never archived.
  const archived = /archiveArtifacts artifacts: [^\n]*/.exec(code)?.[0] ?? '';
  if (!/excludes: '[^']*release-run\/\*\*\/\*\.tar\.gz/.test(archived))
    out.push('the run archives the packed release files');

  // The stages, in the contract's order (so far: Check, dev, dev checks, then the
  // approval's branch: the question, the release tag).
  const order = stages(code).map((stage) => stage.name);
  const expected = [
    'Check',
    'stage-production',
    'dev',
    'dev checks',
    'Approval',
    'Ask the approvers',
    'Release tag',
    'production',
    'production checks',
    'keep or roll back',
    'Finish',
    'rollback-dev',
    'rollback-production',
    'cleanup-dev',
    'cleanup-production',
  ];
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
      // An empty group would open the approval to anyone: check-release.sh refuses it.
      if (!/credentialsId: 'release-approvers', variable: 'APPROVERS'/.test(stage.body))
        out.push("Check does not check the approvers' group");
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
      // smoke.ts's checks differ by server (ReactomeGSA's calls are dev's alone),
      // and release-checks.sh has no default for which.
      if (!/'TARGET="dev" WORK="[^"]*" deploy\/release\/release-checks\.sh smoke /.test(stage.body))
        out.push("dev's smoke tests are not run as dev's (TARGET)");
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
    if (stage.name === 'production') {
      if (sends.join(' ') !== 'check stage switch')
        out.push(`production sends ${sends.join(' ') || 'nothing'}, not check stage switch`);
      if (!/lock\(resource: 'release-production'\)/.test(stage.body))
        out.push('production is not under its lock');
      if (!/credentialsId: 'release-production-ssh'/.test(stage.body))
        out.push("production's steps are not sent to production");
      if (/release-dev/.test(stage.body)) out.push('production names dev');
    }
    if (stage.name === 'production checks') {
      const steps = shellSteps(stage.body).map((step) => step.replace(/^'WORK="[^"]*" /, "'"));
      const wanted = [
        `'deploy/release/production-checks.sh smoke "$RELEASE" "$COMMIT"'`,
        `'deploy/release/release-checks.sh suite "$RELEASE" "$COMMIT"'`,
        `'deploy/release/release-checks.sh external-links "$RELEASE" "$COMMIT"'`,
      ];
      if (steps.join(' ') !== wanted.join(' '))
        out.push(`production checks run ${steps.join(' ') || 'nothing'}, not ${wanted.join(' ')}`);
      if (!/WORK="\$WORKSPACE\/release-run\/production"/.test(stage.body))
        out.push("production checks' reports are not production's");
      if (!/credentialsId: 'release-production-site'/.test(stage.body))
        out.push("production checks are not of production's site");
      // The smoke tests roll back by themselves: under production's lock, never caught.
      const lenient = [...stage.body.matchAll(/catchError\([^)]*\)\s*\{([^}]*)\}/g)]
        .map((m) => m[1] ?? '')
        .join('\n');
      if (lenient.includes('production-checks.sh smoke'))
        out.push("production's smoke tests cannot fail the run");
      if (
        !/lock\(resource: 'release-production'\)\s*\{[^}]*production-checks\.sh smoke/.test(
          stage.body
        )
      )
        out.push("production's smoke tests are not under its lock");
      if (/release-dev/.test(stage.body)) out.push('production checks name dev');
    }
    if (stage.name === 'keep or roll back') {
      if (!decided.test(stage.body))
        out.push('keep or roll back is not asked only when the release checks failed');
      const asked = stage.body.search(
        /withCredentials\(\[string\(credentialsId: 'release-approvers', variable: 'APPROVERS'\)\]\)\s*\{\s*timeout\(time: 72, unit: 'HOURS'\)\s*\{\s*script \{\s*env\.DECISION = input\(/
      );
      const question = /\binput\(([\s\S]*?)\n\s*\)/.exec(stage.body)?.[1] ?? '';
      if (asked < 0 || !/^\s*submitter: env\.APPROVERS,?$/m.test(question))
        out.push("keep or roll back is not the approvers' to answer, for 72 hours");
      if (!/choices: \['keep', 'roll back'\]/.test(question))
        out.push('keep or roll back does not offer keep and roll back');
      const steps = shellSteps(stage.body);
      if (steps.join(' ') !== `'deploy/release/production-checks.sh decide "$RELEASE" "$COMMIT"'`)
        out.push(`keep or roll back runs ${steps.join(' ') || 'nothing'}, not the answer`);
      if (asked < 0 || stage.body.indexOf('production-checks.sh decide') < asked)
        out.push('production rolled back before an approver answers');
    }
    if (stage.name === 'Finish') {
      if (shellSteps(stage.body).join(' ') !== `'deploy/release/finish.sh "$RELEASE"'`)
        out.push('Finish does not print what is left');
      if (!/credentialsId: 'release-production-site'/.test(stage.body))
        out.push("Finish does not name production's site");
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
  // A person's rollback or cleanup: sent under its own server's lock, so it
  // never runs beside a release's steps there.
  for (const stage of topLevel(code)) {
    const target = /^(?:rollback|cleanup)-(dev|production)$/.exec(stage.name)?.[1];
    if (!target) continue;
    const locked = new RegExp(
      `lock\\(resource: 'release-${target}'\\) \\{[\\s\\S]*remote-step\\.sh`
    );
    if (!locked.test(stage.body)) out.push(`${stage.name} is not under ${target}'s lock`);
  }
  // A rollback is production-checks.sh's, after a failed smoke test or an
  // approver's answer, or a person's own call (ACTION=rollback-<target>): never
  // sent straight from the release's stages.
  for (const stage of topLevel(code)) {
    if (/^rollback-(dev|production)$/.test(stage.name)) continue;
    if (/remote-step\.sh "\$RELEASE" rollback/.test(stage.body))
      out.push('a rollback sent without its reason');
  }
  // Each action sends what the contract says, and nothing else.
  for (const action of ACTIONS) {
    const sent = sendsFor(code, action).join(', ');
    if (sent !== SENDS[action].join(', '))
      out.push(
        `ACTION=${action} sends ${sent || 'nothing'}, not ${SENDS[action].join(', ') || 'nothing'}`
      );
  }
  for (const stage of topLevel(code)) {
    const when = actionsOf(stage);
    if (!when.length) out.push(`stage ${stage.name} runs whatever ACTION is`);
    if (/^when\s*\{[\s\S]*\b(expression|not|allOf|branch|beforeAgent)\b/.test(stage.head))
      out.push(`stage ${stage.name}'s when is not ACTION's alone`);
    // A run without Check empties the run's folder itself.
    if (
      !when.includes('release') &&
      !when.includes('stage-production') &&
      !/^\s*\/\/[^\n]*\n\s*dir\('release-run'\) \{ deleteDir\(\) \}|^\s*dir\('release-run'\) \{ deleteDir\(\) \}/.test(
        stage.body.slice(stage.body.indexOf('steps {') + 'steps {'.length)
      )
    )
      out.push(`stage ${stage.name} archives what an earlier run left`);
  }
  const checked = topLevel(code).find((stage) => stage.name === 'Check');
  if (checked && actionsOf(checked).sort().join(' ') !== 'release stage-production')
    out.push(`Check runs for ${actionsOf(checked).join(' ')}, not release stage-production`);
  out.push(...approvalProblems(code));
  return out;
}

/** The job's actions, and the steps each sends, as `<target> <step>` (T043). */
const ACTIONS = [
  'release',
  'stage-production',
  'rollback-dev',
  'rollback-production',
  'cleanup-dev',
  'cleanup-production',
] as const;
const SENDS: Record<(typeof ACTIONS)[number], string[]> = {
  release: [
    'dev check',
    'dev stage',
    'dev switch',
    'production check',
    'production stage',
    'production switch',
  ],
  'stage-production': ['production stage'],
  'rollback-dev': ['dev rollback'],
  'rollback-production': ['production rollback'],
  'cleanup-dev': ['dev cleanup'],
  'cleanup-production': ['production cleanup'],
};

/** The stages directly under `stages`, with what comes before their steps (`head`). */
function topLevel(code: string) {
  const all = stages(code);
  return all
    .filter((stage) => !all.some((other) => other.start < stage.start && stage.end <= other.end))
    .map((stage) => {
      const at = stage.body.search(/\n\s*(steps|stages) \{/);
      return { ...stage, head: (at < 0 ? stage.body : stage.body.slice(0, at)).trim() };
    });
}
/** The ACTION values a top-level stage's `when` names. */
function actionsOf(stage: { head: string }): string[] {
  return [...stage.head.matchAll(/environment name: 'ACTION', value: '([a-z-]+)'/g)].map(
    (m) => m[1] ?? ''
  );
}
/**
 * What a run with ACTION=`action` sends, in order: each remote-step.sh step of each
 * stage the action runs, as `<target> <step>`, the target the SSH credential bound
 * nearest before it.
 */
function sendsFor(code: string, action: string): string[] {
  const out: string[] = [];
  for (const stage of topLevel(code)) {
    if (!actionsOf(stage).includes(action)) continue;
    for (const send of stage.body.matchAll(/remote-step\.sh "\$RELEASE" ([a-z]+)/g)) {
      const before = stage.body.slice(0, send.index);
      const targets = [...before.matchAll(/credentialsId: 'release-(dev|production)-ssh'/g)];
      out.push(`${targets.at(-1)?.[1] ?? 'nowhere'} ${send[1]}`);
    }
  }
  return out;
}

/**
 * The approval (T041): one question, in the first stage of the Approval stage,
 * which only the approvers' group (a credential) may answer, timing out after 72
 * hours, naming the release, the commit, dev's results and the release-tag
 * workflow; and nothing of production's anywhere but after it, inside Approval.
 */
function approvalProblems(code: string): string[] {
  const out: string[] = [];
  const all = stages(code);
  const approval = all.find((stage) => stage.name === 'Approval');
  const ask = all.find((stage) => stage.name === 'Ask the approvers');
  if (!approval || !ask || ask.start < approval.start || ask.end > approval.end) {
    out.push('no Ask the approvers stage inside Approval');
    return out;
  }
  if (all.some((stage) => stage.start > approval.start && stage.start < ask.start))
    out.push('a stage inside Approval before the question');
  const inputs = [...ask.body.matchAll(/\binput\s*\(/g)];
  if (inputs.length !== 1) out.push(`the approval asks ${inputs.length} questions, not one`);
  if (
    !/withCredentials\(\[string\(credentialsId: 'release-approvers', variable: 'APPROVERS'\)\]\)\s*\{\s*timeout\(time: 72, unit: 'HOURS'\)\s*\{\s*input\(/.test(
      ask.body
    )
  )
    out.push("the approval is not the approvers' alone for 72 hours");
  const question = /\binput\(([\s\S]*?)\n\s*\)/.exec(ask.body)?.[1] ?? '';
  if (!/^\s*submitter: env\.APPROVERS$/m.test(question)) out.push('the approval has no submitter');
  for (const [what, pattern] of [
    ['the release', /\$\{params\.RELEASE\}/],
    ['the commit', /\$\{params\.COMMIT\}/],
    ["dev's results", /release-run\/dev/],
    ['the release-tag workflow', /Tag release images/],
  ] as const) {
    if (!pattern.test(question)) out.push(`the approval does not name ${what}`);
  }
  // Production's: its credentials, the release tag's check, a stage named for it.
  const production =
    /release-production|check-release-tag\.sh|stage\('[^']*(?:production|Release tag|Finish)[^']*'\)/gi;
  // Outside it, only in a stage no release runs (ACTION=stage-production, a rollback,
  // a cleanup: a person's own call, sending its one step).
  const others = topLevel(code).filter(
    (stage) =>
      stage.name !== 'Approval' && actionsOf(stage).length && !actionsOf(stage).includes('release')
  );
  for (const found of code.matchAll(production)) {
    if (found.index > ask.end && found.index < approval.end) continue;
    if (others.some((stage) => found.index >= stage.start && found.index < stage.end)) continue;
    out.push(`production's ${found[0]} outside the approval's branch`);
  }
  return out;
}

const jenkinsfile = readFileSync(FILE, 'utf8');
const contract = readFileSync(CONTRACT, 'utf8');

describe('deploy/release/Jenkinsfile', () => {
  it('is thin, names what the contract does, and runs its stages in order', () => {
    expect(problems(jenkinsfile, contract)).toEqual([]);
  });

  it("gives upload-files.sh the registry, for content-node's image at the commit (T053)", () => {
    const upload = /withCredentials\(\[([^\]]*)\]\)\s*\{\s*sh '[^']*upload-files\.sh/.exec(
      jenkinsfile
    )?.[1];
    expect(upload).toBeDefined();
    for (const id of ['release-s3-prefix', 'release-file-sources', 'release-registry'])
      expect(upload).toContain(`credentialsId: '${id}'`);
  });
});

describe('each ACTION sends its own steps, to its own server, and nothing else (T043)', () => {
  it.each(ACTIONS)('%s', (action) => {
    expect(sendsFor(jenkinsfile, action)).toEqual(SENDS[action]);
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
      'stages dev, Check, stage-production, dev checks, Approval, Ask the approvers, Release tag, production, production checks, keep or roll back, Finish, rollback-dev, rollback-production, cleanup-dev, cleanup-production, not Check, stage-production, dev, dev checks, Approval, Ask the approvers, Release tag, production, production checks, keep or roll back, Finish, rollback-dev, rollback-production, cleanup-dev, cleanup-production'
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

  it("refuses dev's smoke tests run without naming dev", () => {
    const smoke = 'deploy/release/release-checks.sh smoke "$RELEASE" "$COMMIT"';
    for (const target of ['', 'TARGET="production" ']) {
      const planted = swap(
        `sh 'TARGET="dev" WORK="$WORKSPACE/release-run/dev" ${smoke}'`,
        `sh '${target}WORK="$WORKSPACE/release-run/dev" ${smoke}'`
      );
      expect(problems(planted, contract), target).toContain(
        "dev's smoke tests are not run as dev's (TARGET)"
      );
    }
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
      '          sh \'TARGET="dev" WORK="$WORKSPACE/release-run/dev" deploy/release/release-checks.sh smoke "$RELEASE" "$COMMIT"\'\n',
      '          warnError(\'smoke\') {\n            sh \'TARGET="dev" WORK="$WORKSPACE/release-run/dev" deploy/release/release-checks.sh smoke "$RELEASE" "$COMMIT"\'\n          }\n'
    );
    expect(problems(warned, contract)).toContain('a failure let through: warnError');
    const smoke =
      '          sh \'TARGET="dev" WORK="$WORKSPACE/release-run/dev" deploy/release/release-checks.sh smoke "$RELEASE" "$COMMIT"\'\n';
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
    expect(problems(twice, contract)).toContain('a catchError around something else: ');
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

  it('refuses production before the question, or outside the approval', () => {
    const tag =
      /\n {8}\/\/ Checked, never made[\s\S]*?\n {8}stage\('Release tag'\) \{[\s\S]*?\n {8}\}\n/.exec(
        jenkinsfile
      )?.[0];
    expect(tag).toBeDefined();
    const before = jenkinsfile
      .replace(tag ?? '', '\n')
      .replace(
        "      stages {\n        stage('Ask the approvers')",
        `      stages {${tag}        stage('Ask the approvers')`
      );
    expect(problems(before, contract)).toContain(
      "production's stage('Release tag') outside the approval's branch"
    );
    const production = `    stage('production') {\n      steps {\n        withCredentials([string(credentialsId: 'release-production-ssh', variable: 'SSH_TARGET')]) {\n          sh 'deploy/release/remote-step.sh "$RELEASE" switch'\n        }\n      }\n    }\n\n`;
    const outside = swap("    stage('Approval') {\n", `${production}    stage('Approval') {\n`);
    expect(problems(outside, contract)).toContain(
      "production's stage('production') outside the approval's branch"
    );
    expect(problems(outside, contract)).toContain(
      "production's release-production outside the approval's branch"
    );
  });

  it('refuses an approval anyone may give, without its timeout, or naming too little', () => {
    const anyone = swap('                  submitter: env.APPROVERS\n', '');
    expect(problems(anyone, contract)).toContain('the approval has no submitter');
    const forever = swap("timeout(time: 72, unit: 'HOURS')", "timeout(time: 720, unit: 'HOURS')");
    expect(problems(forever, contract)).toContain(
      "the approval is not the approvers' alone for 72 hours"
    );
    const silent = swap('with the Tag release images workflow', 'with the workflow');
    expect(problems(silent, contract)).toContain(
      'the approval does not name the release-tag workflow'
    );
    const unchecked = swap(
      "          string(credentialsId: 'release-registry', variable: 'REGISTRY'),\n          string(credentialsId: 'release-approvers', variable: 'APPROVERS')\n",
      "          string(credentialsId: 'release-registry', variable: 'REGISTRY')\n"
    );
    expect(problems(unchecked, contract)).toContain("Check does not check the approvers' group");
  });

  it('refuses production rolled back on a release-check failure without asking', () => {
    const ask =
      /\n {12}withCredentials\(\[string\(credentialsId: 'release-approvers'[\s\S]*?\n {12}\}\n(?= {12}lock)/.exec(
        jenkinsfile.slice(jenkinsfile.indexOf("stage('keep or roll back')"))
      )?.[0];
    expect(ask).toBeDefined();
    // The question gone, production rolled back straight after the failed checks.
    const unasked = jenkinsfile
      .replace(ask ?? '', '\n')
      .replace(
        'deploy/release/production-checks.sh decide "$RELEASE" "$COMMIT"',
        'deploy/release/remote-step.sh "$RELEASE" rollback'
      );
    const found = problems(unasked, contract);
    expect(found).toContain('a rollback sent without its reason');
    expect(found).toContain('production rolled back before an approver answers');
    // Or the release checks run as the smoke tests are, rolling back by themselves.
    const asSmoke = swap(
      'release-run/production" deploy/release/release-checks.sh suite "$RELEASE" "$COMMIT"',
      'release-run/production" deploy/release/production-checks.sh smoke "$RELEASE" "$COMMIT"'
    );
    expect(problems(asSmoke, contract).some((p) => p.startsWith('production checks run '))).toBe(
      true
    );
  });

  it("refuses production's smoke tests caught, its steps unlocked, and a second script", () => {
    const smoke =
      '                sh \'WORK="$WORKSPACE/release-run/production" deploy/release/production-checks.sh smoke "$RELEASE" "$COMMIT"\'\n';
    const caught = swap(
      smoke,
      `                catchError(buildResult: 'FAILURE', stageResult: 'FAILURE', catchInterruptions: false) {\n  ${smoke}                }\n`
    );
    expect(problems(caught, contract)).toContain("production's smoke tests cannot fail the run");
    const unlocked = jenkinsfile.replaceAll(
      "lock(resource: 'release-production')",
      "lock(resource: 'release-dev')"
    );
    expect(problems(unlocked, contract)).toContain('production is not under its lock');
    const script = swap(
      "    stage('dev') {\n      when { environment name: 'ACTION', value: 'release' }\n      steps {\n",
      "    stage('dev') {\n      when { environment name: 'ACTION', value: 'release' }\n      steps {\n        script {\n          echo 'x'\n        }\n"
    );
    expect(problems(script, contract)).toContain(
      'a script block that is not the answer to keep or roll back'
    );
    const result = swap(
      "expression { currentBuild.currentResult == 'FAILURE' }",
      "expression { currentBuild.result = 'SUCCESS' }"
    );
    expect(problems(result, contract)).toContain('a failure let through: currentBuild');
  });

  it('refuses a cleanup-production that also cleans up dev', () => {
    const both = swap(
      "      when { environment name: 'ACTION', value: 'cleanup-dev' }",
      "      when {\n        anyOf {\n          environment name: 'ACTION', value: 'cleanup-dev'\n          environment name: 'ACTION', value: 'cleanup-production'\n        }\n      }"
    );
    expect(problems(both, contract)).toContain(
      'ACTION=cleanup-production sends dev cleanup, production cleanup, not production cleanup'
    );
    const stray = swap(
      "      when { environment name: 'ACTION', value: 'cleanup-production' }",
      "      when { environment name: 'ACTION', value: 'cleanup-production' }\n      // stray"
    ).replace(
      /(stage\('cleanup-production'\)[\s\S]*?sh 'deploy\/release\/remote-step\.sh "\$RELEASE" cleanup'\n)/,
      "$1            withCredentials([string(credentialsId: 'release-dev-ssh', variable: 'SSH_TARGET')]) {\n              sh 'deploy/release/remote-step.sh \"$RELEASE\" cleanup'\n            }\n"
    );
    expect(problems(stray, contract)).toContain(
      'ACTION=cleanup-production sends production cleanup, dev cleanup, not production cleanup'
    );
  });

  it('refuses a stage for every action, a rollback in the release, and a run archiving old reports', () => {
    const always = swap(
      "    stage('dev') {\n      when { environment name: 'ACTION', value: 'release' }\n",
      "    stage('dev') {\n"
    );
    expect(problems(always, contract)).toContain('stage dev runs whatever ACTION is');
    const back = swap(
      '            sh \'deploy/release/remote-step.sh "$RELEASE" switch\'\n          }\n        }\n      }\n    }\n\n    // Smoke',
      '            sh \'deploy/release/remote-step.sh "$RELEASE" switch\'\n            sh \'deploy/release/remote-step.sh "$RELEASE" rollback\'\n          }\n        }\n      }\n    }\n\n    // Smoke'
    );
    expect(problems(back, contract)).toContain('a rollback sent without its reason');
    const stale = jenkinsfile.replace(
      /(stage\('rollback-dev'\)[\s\S]*?)\n {8}\/\/ No Check[^\n]*\n {8}dir\('release-run'\) \{ deleteDir\(\) \}/,
      '$1'
    );
    expect(problems(stale, contract)).toContain(
      'stage rollback-dev archives what an earlier run left'
    );
  });

  it("refuses a rollback or a cleanup not under its own server's lock", () => {
    for (const [action, from, to] of [
      ['rollback-dev', 'release-dev', 'release-production'],
      ['rollback-production', 'release-production', 'release-dev'],
      ['cleanup-dev', 'release-dev', 'release'],
      ['cleanup-production', 'release-production', 'release-dev'],
    ] as const) {
      const moved = jenkinsfile.replace(
        new RegExp(`(stage\\('${action}'\\)[\\s\\S]*?lock\\(resource: ')${from}'`),
        `$1${to}'`
      );
      expect(moved, action).not.toBe(jenkinsfile);
      const target = action.split('-')[1];
      expect(problems(moved, contract), action).toContain(
        `${action} is not under ${target}'s lock`
      );
    }
  });

  it('refuses a run that archives the packed release files', () => {
    const packed = swap("excludes: 'release-run/**/*.tar.gz, ", "excludes: '");
    expect(problems(packed, contract)).toContain('the run archives the packed release files');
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
