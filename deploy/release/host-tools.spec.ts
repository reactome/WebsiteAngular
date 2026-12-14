// @vitest-environment node
//
// No tool on the release server's host but docker, git, ssh and the shell's own (spec
// 035 T053, research R20). The release server has no Node.js, and runs nothing else on
// its host: Node and TypeScript steps run in the release's content-node image, AWS in
// the AWS CLI's official image (deploy/release/tool-images.env), Playwright in its own.
// This reads every Jenkinsfile's `sh` steps here and every script they run, and refuses
// `node`, `npx`, `python` (any version), `pip`, `java`, `aws` or `R` in command
// position: outside a `docker run`'s arguments (a word after the first of a command is
// never in command position) and outside text printed for a person (quoted text is not
// a command; a command substitution inside it is).
//
// deploy-release.sh is outside the rule: it runs on dev and production, not the release
// server, from a copy a person installed; its node step already runs in the
// content-node image, and its `aws` calls use those servers' own CLI (R20, OQ14).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const HERE = import.meta.dirname;
const ROOT = join(HERE, '..', '..');
const NOT_COVERED = new Set(['deploy-release.sh']);
const FORBIDDEN = /^(node|npx|python[0-9.]*|pip[0-9.]*|java|aws|R)$/;

/** The end of a `$(`, `<(` or `>(` body opened just before `start`: the index of its `)`. */
function closing(src: string, start: number): number {
  let depth = 1;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (c === '\\') i++;
    else if (c === "'") i = src.indexOf("'", i + 1) < 0 ? src.length : src.indexOf("'", i + 1);
    else if (c === '"') {
      for (i++; i < src.length && src[i] !== '"'; i++) {
        if (src[i] === '\\') i++;
        else if (src[i] === '$' && src[i + 1] === '(') i = closing(src, i + 2);
      }
    } else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return i;
  }
  return src.length;
}

/**
 * The script with every quoted text, parameter expansion and `[[ ]]` test made one
 * placeholder word (a quoted literal that is a plain word is kept, so `"node" x` is
 * still read), comments and line continuations gone, and the body of every command
 * substitution and process substitution taken out, into `inner`, to be read as a
 * script of its own.
 */
function skeleton(src: string, inner: string[]): string {
  let out = '';
  const atWordStart = (i: number) => i === 0 || /[\s;&|()]/.test(src[i - 1] ?? '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i] ?? '';
    const next = src[i + 1] ?? '';
    if (c === '\\') {
      out += next === '\n' ? ' ' : '_';
      i++;
    } else if (c === '#' && atWordStart(i)) {
      while (i < src.length && src[i] !== '\n') i++;
      out += '\n';
    } else if (c === "'") {
      const end = src.indexOf("'", i + 1) < 0 ? src.length : src.indexOf("'", i + 1);
      const text = src.slice(i + 1, end);
      out += /^[\w./-]+$/.test(text) ? text : '_';
      i = end;
    } else if (c === '"') {
      let text = '';
      let plain = true;
      for (i++; i < src.length && src[i] !== '"'; i++) {
        if (src[i] === '\\') {
          i++;
          plain = false;
        } else if (src[i] === '$' && src[i + 1] === '(') {
          const end = closing(src, i + 2);
          inner.push(src.slice(i + 2, end));
          i = end;
          plain = false;
        } else if (src[i] === '`') {
          const end = src.indexOf('`', i + 1) < 0 ? src.length : src.indexOf('`', i + 1);
          inner.push(src.slice(i + 1, end));
          i = end;
          plain = false;
        } else {
          if (src[i] === '$') plain = false;
          text += src[i];
        }
      }
      out += plain && /^[\w./-]+$/.test(text) ? text : '_';
    } else if ((c === '$' || c === '<' || c === '>') && next === '(') {
      const end = closing(src, i + 2);
      // $(( )) is arithmetic, which runs nothing.
      if (!(c === '$' && src[i + 2] === '(')) inner.push(src.slice(i + 2, end));
      out += '_';
      i = end;
    } else if (c === '`') {
      const end = src.indexOf('`', i + 1) < 0 ? src.length : src.indexOf('`', i + 1);
      inner.push(src.slice(i + 1, end));
      out += '_';
      i = end;
    } else if (c === '$' && next === '{') {
      let depth = 0;
      for (; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}' && --depth === 0) break;
      }
      out += '_';
    } else if (c === '[' && next === '[' && atWordStart(i)) {
      // A test: its words are operands, never commands, but a substitution in it runs.
      const end = src.indexOf(']]', i + 2) < 0 ? src.length : src.indexOf(']]', i + 2);
      skeleton(src.slice(i + 2, end), inner);
      out += '[[ _ ]]';
      i = end + 1;
    } else out += c;
  }
  return out;
}

const RESERVED = new Set([
  'if',
  'then',
  'else',
  'elif',
  'fi',
  'do',
  'done',
  'while',
  'until',
  'esac',
  '!',
  'time',
  'function',
]);
/** Words that run the word after them. */
const PREFIXES = new Set(['exec', 'command', 'env', 'sudo', 'nohup', 'nice', 'xargs', 'builtin']);

/** Every word in command position in a script, with the command it begins. */
function commands(src: string): { word: string; command: string }[] {
  const inner: string[] = [];
  const flat = skeleton(src, inner)
    // Redirections that name a descriptor are not separators.
    .replace(/[0-9]*[<>]&[0-9-]*/g, ' ')
    .replace(/&>>?/g, ' > ');
  const found: { word: string; command: string }[] = [];
  for (const part of flat.split(/\n|;|&&|\|\||\||&|\(|\)|\{|\}/)) {
    const words = part.trim().split(/\s+/).filter(Boolean);
    let i = 0;
    while (i < words.length) {
      const word = words[i] ?? '';
      if (
        RESERVED.has(word) ||
        PREFIXES.has(word) ||
        /^[A-Za-z_][A-Za-z0-9_]*(\[[^\]]*\])?\+?=/.test(word) ||
        /^[0-9]*[<>]/.test(word)
      ) {
        // A redirection's target is the word after it, when written apart.
        i += /^[0-9]*[<>]+$/.test(word) ? 2 : 1;
      } else if (word === 'timeout') i += 2;
      else break;
    }
    const word = words[i];
    // `for x in …` and `case x in` name no command; their bodies are parts of their own.
    if (word === undefined || word === 'for' || word === 'case' || word === 'select') continue;
    found.push({ word: basename(word), command: words.slice(i).join(' ') });
  }
  for (const body of inner) found.push(...commands(body));
  return found;
}

/** Each forbidden tool a script runs on the host, as `<tool>: <command>`. */
function hostTools(src: string): string[] {
  return commands(src)
    .filter(({ word }) => FORBIDDEN.test(word))
    .map(({ word, command }) => `${word}: ${command.slice(0, 80)}`);
}

/** Each `sh` step's script in a Jenkinsfile; refuses one it cannot read. */
function shellSteps(text: string): string[] {
  const steps: string[] = [];
  const total = [...text.matchAll(/^\s*sh[\s(]/gm)].length;
  for (const match of text.matchAll(
    /^\s*sh\s*\(?\s*(?:script:\s*)?('''[\s\S]*?'''|"""[\s\S]*?"""|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")/gm
  )) {
    const quoted = match[1] ?? '';
    const fence = quoted.startsWith("'''") || quoted.startsWith('"""') ? 3 : 1;
    steps.push(quoted.slice(fence, quoted.length - fence));
  }
  if (steps.length !== total) throw new Error('a sh step this check cannot read');
  return steps;
}

/** The scripts of this repository a script names (comments aside), by path from the root. */
function scriptsNamed(src: string): string[] {
  const text = src.replace(/^\s*#.*$/gm, '');
  const named = new Set<string>();
  for (const [, name] of text.matchAll(/\$\{?here\}?\/([\w.-]+\.sh)\b/g))
    named.add(`deploy/release/${name}`);
  for (const [, path] of text.matchAll(/(?:^|[\s"'=])((?:[\w.-]+\/)+[\w.-]+\.sh)\b/gm))
    if (!path?.startsWith('/')) named.add(path ?? '');
  return [...named];
}

const JENKINSFILES = readdirSync(HERE)
  .filter((name) => /(^|\.)Jenkinsfile$/.test(name))
  .map((name) => `deploy/release/${name}`);

/** Every script the Jenkinsfiles run, and every script those run, by path from the root. */
function scriptsRun(): Set<string> {
  const seen = new Set<string>();
  const queue = JENKINSFILES.flatMap((file) =>
    shellSteps(readFileSync(join(ROOT, file), 'utf8')).flatMap(scriptsNamed)
  );
  while (queue.length) {
    const path = queue.shift() ?? '';
    if (seen.has(path)) continue;
    seen.add(path);
    if (existsSync(join(ROOT, path)))
      queue.push(...scriptsNamed(readFileSync(join(ROOT, path), 'utf8')));
  }
  return seen;
}

/** What the rule reads: the scripts run, and every script here but the one it leaves out. */
function scriptsRead(): string[] {
  const here = readdirSync(HERE)
    .filter((name) => name.endsWith('.sh') && !NOT_COVERED.has(name))
    .map((name) => `deploy/release/${name}`);
  return [...new Set([...here, ...scriptsRun()])].sort();
}

describe('the release server runs no tool on its host but docker, git, ssh and the shell', () => {
  it('finds the Jenkinsfiles and the scripts they run', () => {
    expect(JENKINSFILES).toContain('deploy/release/Jenkinsfile');
    const run = scriptsRun();
    for (const script of [
      'deploy/release/check-release.sh',
      'deploy/release/upload-files.sh',
      'deploy/release/remote-step.sh',
      'deploy/release/release-checks.sh',
      'deploy/release/production-checks.sh',
      'deploy/release/finish.sh',
    ])
      expect(run).toContain(script);
    // Each exists, and none is the one script outside the rule.
    for (const script of run) {
      expect(existsSync(join(ROOT, script)), script).toBe(true);
      expect(NOT_COVERED.has(basename(script)), script).toBe(false);
    }
  });

  it("refuses none of the Jenkinsfiles' sh steps", () => {
    for (const file of JENKINSFILES) {
      const steps = shellSteps(readFileSync(join(ROOT, file), 'utf8'));
      expect(steps.length, file).toBeGreaterThan(0);
      expect(steps.flatMap(hostTools), file).toEqual([]);
    }
  });

  it('reads the commands a script runs, so what it refuses is not refused by reading nothing', () => {
    const words = new Set(
      commands(readFileSync(join(HERE, 'upload-files.sh'), 'utf8')).map(({ word }) => word)
    );
    for (const word of ['docker', 'tar', 'sha256sum', 'stat', 'mkdir', 'rm', 'sed', 'id', 'fail'])
      expect(words, word).toContain(word);
  });

  it('refuses none of the scripts they run', () => {
    for (const script of scriptsRead())
      expect(hostTools(readFileSync(join(ROOT, script), 'utf8')), script).toEqual([]);
  });

  it('refuses each tool in command position, however it is reached', () => {
    for (const planted of [
      'node tools/release-check/manifest.ts write',
      '  aws s3 cp --only-show-errors "$file" "s3://$bucket/$key" || fail x',
      'stored="$(aws s3api head-object --bucket "$bucket")"',
      'x=$(python3 -c 1)',
      'echo "$(npx tsc)"',
      'FOO=1 java -jar x.jar',
      'if ! R --version >/dev/null 2>&1; then exit 1; fi',
      'true && ./bin/node x.ts',
      'exec pip3 install x',
      'cat <(node x.ts)',
      'run() {\n  node \\\n    x.ts\n}',
      '[[ $(node -v) == v24* ]]',
      'for x in a b; do aws s3 ls; done',
      'tar -czf - . | aws s3 cp - s3://b/k',
      '"node" x.ts',
    ])
      expect(hostTools(planted), planted).not.toEqual([]);
  });

  it("leaves a docker run's arguments and text printed for a person alone", () => {
    for (const fine of [
      'docker run --rm --entrypoint node "$id" /m/manifest.ts validate',
      'docker run --rm --network host "$aws_image" s3 cp /upload/x s3://b/k',
      'docker run --rm \\\n  --network none "$id" \\\n  node /m/x.ts',
      'printf \'finish: %s\\n\' "  node tools/content-node/warm.ts https://$site $release"',
      "echo 'run node or aws by hand'",
      '# node tools/release-check/manifest.ts, in a comment',
      'fail "could not run aws"',
      '[[ $release =~ ^(node|aws)$ ]] || usage x',
      'echo hi 2>&1 >/dev/null',
    ])
      expect(hostTools(fine), fine).toEqual([]);
  });

  it('refuses a Jenkinsfile step running a tool on the host, and a step it cannot read', () => {
    const jenkinsfile = readFileSync(join(HERE, 'Jenkinsfile'), 'utf8');
    const planted = jenkinsfile.replace(
      'sh \'deploy/release/finish.sh "$RELEASE"\'',
      'sh \'node tools/content-node/warm.ts "$SITE" "$RELEASE"\''
    );
    expect(planted).not.toBe(jenkinsfile);
    expect(shellSteps(planted).flatMap(hostTools)).toEqual([
      'node: node tools/content-node/warm.ts _ _',
    ]);
    expect(() => shellSteps(`${jenkinsfile}\n        sh script: someVariable\n`)).toThrow(
      'a sh step this check cannot read'
    );
  });
});

describe('tool-images.env', () => {
  it('names one image, the AWS CLI, by version and digest', () => {
    const lines = readFileSync(join(HERE, 'tool-images.env'), 'utf8')
      .split('\n')
      .filter((line) => line.trim() !== '' && !line.startsWith('#'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(
      /^AWS_CLI_IMAGE=[a-z0-9]+([._-][a-z0-9]+)*(\/[a-z0-9]+([._-][a-z0-9]+)*)*:[0-9]+(\.[0-9]+)*@sha256:[0-9a-f]{64}$/
    );
  });

  it('is read by upload-files.sh in the form held here', () => {
    // The script's own reading of it: the same line, refused in any other form.
    const script = readFileSync(join(HERE, 'upload-files.sh'), 'utf8');
    expect(script).toContain('tool-images.env');
    expect(script).toContain('AWS_CLI_IMAGE=');
  });
});
