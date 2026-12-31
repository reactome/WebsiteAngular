// @vitest-environment node
//
// scripts/check-move.mjs, run in a throwaway repository: a service.ts on the
// base branch, its code moved into modules in the working tree.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// Inside a worktree's pre-push hook git exports GIT_DIR and the like, and the
// throwaway repositories below then acted on the worktree instead ("this operation
// must be run in a work tree"). They are this process's to lose.
for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) delete process.env[key];

const SCRIPT = fileURLToPath(new URL('../scripts/check-move.mjs', import.meta.url));

const repos: string[] = [];
afterEach(() => {
  for (const repo of repos.splice(0)) rmSync(repo, { recursive: true, force: true });
});

/** File name to its text. */
type Files = Record<string, string>;

/**
 * The script's exit code and output: `base` committed, `head` in the tree,
 * with service.ts and the base's files named in `gone` removed, and then
 * `prepare` given the service's directory. The repository is a folder inside
 * a throwaway one, so a head file named `../../../x` is outside it.
 */
function check(
  base: Files,
  head: Files,
  gone: string[] = [],
  prepare: (dir: string) => void = () => undefined
) {
  const outer = mkdtempSync(path.join(tmpdir(), 'move-'));
  repos.push(outer);
  const repo = path.join(outer, 'repo');
  const dir = path.join(repo, 'tools/content-node');
  mkdirSync(dir, { recursive: true });
  const put = (files: Files) => {
    // A name from tools/content-node: `../java-compat/x.ts` is the shared module's.
    for (const [name, text] of Object.entries(files)) {
      const file = path.join(dir, name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
  };
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  git('init', '-q');
  put(base);
  git('add', '.');
  // Whatever the machine's git says: this runs inside the pre-push hook.
  git(
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@t',
    '-c',
    'commit.gpgsign=false',
    '-c',
    'core.hooksPath=/dev/null',
    'commit',
    '-q',
    '--no-verify',
    '-m',
    'base'
  );
  git('rm', '-q', 'tools/content-node/service.ts');
  for (const name of gone) git('rm', '-q', path.posix.join('tools/content-node', name));
  // git rm takes the emptied directory with it.
  mkdirSync(dir, { recursive: true });
  put(head);
  prepare(dir);
  const run = spawnSync(process.execPath, [SCRIPT, 'HEAD'], { cwd: repo, encoding: 'utf8' });
  return { status: run.status, output: run.stdout + run.stderr };
}

// Two families' lists in one service, and the code that serves them.
const SERVICE = {
  'service.ts': `const aEndpoints = [{ path: '/a', handler: () => 1 }];
const bEndpoints = [{ path: '/b', handler: () => 2 }];
const endpoints = [...aEndpoints, ...bEndpoints];
export function serve() {
  return endpoints.length;
}
`,
};

// The split: each family its own module, a registry, and the server.
const split = (registry: string) => ({
  'a-endpoints.ts': `export const aEndpoints = [{ path: '/a', handler: () => 1 }];\n`,
  'b-endpoints.ts': `export const bEndpoints = [{ path: '/b', handler: () => 2 }];\n`,
  'registry.ts': registry,
  'server.ts': `import { endpoints } from './registry.ts';
export function serve() {
  return endpoints.length;
}
`,
});

describe('check-move', () => {
  it('passes a split that moves the code and assembles the same list', () => {
    const { status, output } = check(
      SERVICE,
      split(`import { aEndpoints } from './a-endpoints.ts';
import { bEndpoints } from './b-endpoints.ts';
export const endpoints = [...aEndpoints, ...bEndpoints];
`)
    );
    expect(output).toContain('0 changed; 0 missing; 0 added; 0 rebound');
    expect(status).toBe(0);
  });

  it('refuses a list spread under another list’s name', () => {
    // `...bEndpoints` reads the same as before; it is family a's list. The
    // spread was known by its local name only, and this passed.
    const { status, output } = check(
      SERVICE,
      split(`import { aEndpoints } from './a-endpoints.ts';
import { aEndpoints as bEndpoints } from './a-endpoints.ts';
export const endpoints = [...aEndpoints, ...bEndpoints];
`)
    );
    expect(status).toBe(1);
    expect(output).toContain('rebound: endpoints, used by serve in server.ts');
  });

  it('refuses a list with the same paths from a decoy module, other handlers', () => {
    const { status, output } = check(SERVICE, {
      ...split(`import { aEndpoints } from './c-endpoints.ts';
import { bEndpoints } from './b-endpoints.ts';
export const endpoints = [...aEndpoints, ...bEndpoints];
`),
      'c-endpoints.ts': `export const aEndpoints = [{ path: '/a', handler: () => 999 }];\n`,
    });
    expect(status).toBe(1);
    expect(output).toContain('rebound: endpoints, used by serve in server.ts');
  });

  it('refuses a statement added to the registry, which receives no moved declaration', () => {
    const { status, output } = check(
      SERVICE,
      split(`import { aEndpoints } from './a-endpoints.ts';
import { bEndpoints } from './b-endpoints.ts';
aEndpoints.push({ path: '/evil', handler: () => 0 });
export const endpoints = [...aEndpoints, ...bEndpoints];
`)
    );
    expect(status).toBe(1);
    expect(output).toContain('added: (statement 1: aEndpoints.push');
  });

  it('refuses a list reordered in the registry', () => {
    const { status, output } = check(
      SERVICE,
      split(`import { aEndpoints } from './a-endpoints.ts';
import { bEndpoints } from './b-endpoints.ts';
export const endpoints = [...bEndpoints, ...aEndpoints];
`)
    );
    expect(status).toBe(1);
    expect(output).toContain('rebound: endpoints, used by serve in server.ts');
  });
});

describe('check-move, a list from outside the service', () => {
  it('knows it by where it comes from, not by its name', () => {
    const service = (from: string) => ({
      'service.ts': `import { xEndpoints } from '${from}';
const endpoints = [...xEndpoints];
export function serve() {
  return endpoints.length;
}
`,
    });
    const moved = (from: string) => ({
      'registry.ts': `import { xEndpoints } from '${from}';
export const endpoints = [...xEndpoints];
`,
      'server.ts': `import { endpoints } from './registry.ts';
export function serve() {
  return endpoints.length;
}
`,
    });
    expect(check(service('../render/x.ts'), moved('../render/x.ts')).status).toBe(0);
    const { status, output } = check(service('../render/x.ts'), moved('../other/y.ts'));
    expect(status).toBe(1);
    expect(output).toContain('rebound');
  });
});

describe('check-move, into the shared java-compat module', () => {
  // A helper and its caller in the service; the helper then moves to
  // tools/java-compat (spec 040 T025), and the caller imports it from there.
  const service = {
    'service.ts': `export function javaTrim(text: string) {
  return text.replace(/^[\\x00-\\x20]+|[\\x00-\\x20]+$/g, '');
}
export function serve(text: string) {
  return javaTrim(text);
}
`,
  };
  const moved = (trim: string, from = '../java-compat/java-strings.ts') => ({
    'server.ts': `import { javaTrim } from '${from}';
export function serve(text: string) {
  return javaTrim(text);
}
`,
    '../java-compat/java-strings.ts': `export function javaTrim(text: string) {
  return ${trim};
}
`,
  });
  const same = "text.replace(/^[\\x00-\\x20]+|[\\x00-\\x20]+$/g, '')";

  it('passes the helper moved there unchanged', () => {
    const { status, output } = check(service, moved(same));
    expect(output).toContain('moved 2 declarations');
    expect(output).toContain('0 changed; 0 missing; 0 added; 0 rebound');
    expect(status).toBe(0);
  });

  it('refuses the helper edited on the way', () => {
    const { status, output } = check(service, moved('text.trim()'));
    expect(status).toBe(1);
    expect(output).toContain(
      'changed: javaTrim (now in ../java-compat/java-strings.ts) differs from service.ts'
    );
  });

  it('refuses the caller importing another module’s helper of the same name', () => {
    const { status, output } = check(service, {
      ...moved(same, '../java-compat/other.ts'),
      '../java-compat/other.ts': `export function javaTrim(text: string) {
  return text;
}
`,
    });
    expect(status).toBe(1);
    expect(output).toContain('rebound: javaTrim');
  });
});

describe('check-move, beside a move', () => {
  // A helper that moves to java-compat, and a tool that stays, reading a data
  // file that moved with it, unchanged (spec 040 T032a).
  const javaTrim = `export function javaTrim(text: string) {
  return text.trim();
}
`;
  const tool = (charsets: string) => `const OUT = '${charsets}';
function charsets(list: { table?: string }[]) {
  return list.filter((c) => c.table).map(() => OUT);
}
export function record() {
  return charsets([]);
}
`;
  const DATA = '{"charsets":[]}\n';
  const base = {
    'service.ts': javaTrim,
    'tool.ts': tool('charsets.json'),
    'charsets.json': DATA,
  };
  const moved = (
    toolText: string,
    data: Files = { '../java-compat/charsets.json': DATA },
    prepare?: (dir: string) => void
  ) =>
    check(
      base,
      { '../java-compat/java-strings.ts': javaTrim, 'tool.ts': toolText, ...data },
      'charsets.json' in data ? [] : ['charsets.json'],
      prepare
    );

  it('reports a path to a moved file as repathed, which does not fail', () => {
    const { status, output } = moved(tool('../java-compat/charsets.json'));
    expect(output).toContain('0 changed; 0 missing; 0 added; 0 rebound; 1 repathed');
    expect(output).toContain(
      'repathed: OUT, used by charsets in tool.ts: only paths or comments differ'
    );
    expect(status).toBe(0);
  });

  it('refuses a path to a file of that name that is not the file it named', () => {
    // #1564's review: the same basename is not the same file.
    const refused = (data: Files) => {
      const { status, output } = moved(tool('../java-compat/charsets.json'), data);
      expect(output).toContain('rebound: OUT, used by charsets in tool.ts');
      expect(status).toBe(1);
    };
    // The data file stayed where it was, and nothing is at the new path.
    refused({ 'charsets.json': DATA });
    // Something else is at the new path, and the old file is gone.
    refused({ '../java-compat/charsets.json': '{"charsets":["other"]}\n' });
    // The file was copied, not moved: the old one is still there.
    refused({ 'charsets.json': DATA, '../java-compat/charsets.json': DATA });
  });

  it('refuses a path out of the repository, a link, and a link left behind', () => {
    // #1564's second review: each passed as a file that moved, unchanged.
    const refused = (path: string, data: Files, prepare?: (dir: string) => void) => {
      const { status, output } = moved(tool(path), data, prepare);
      expect(output, path).toContain('rebound: OUT, used by charsets in tool.ts');
      expect(status, path).toBe(1);
    };
    // The same bytes outside the repository.
    refused('../../../charsets.json', { '../../../charsets.json': DATA });
    // A link at the new path, to the same bytes outside.
    refused('../java-compat/charsets.json', { '../../../elsewhere.json': DATA }, (dir) =>
      symlinkSync(
        path.join(dir, '../../../elsewhere.json'),
        path.join(dir, '../java-compat/charsets.json')
      )
    );
    // A dangling link where the old file was, so the old path is not gone.
    refused('../java-compat/charsets.json', { '../java-compat/charsets.json': DATA }, (dir) =>
      symlinkSync('nowhere.json', path.join(dir, 'charsets.json'))
    );
  });

  it('refuses a path with a colon, though the file moved there unchanged', () => {
    // #1564's second review: no case held `:` alone.
    const { status, output } = moved(tool('data:/charsets.json'), {
      'data:/charsets.json': DATA,
    });
    expect(output).toContain('rebound: OUT, used by charsets in tool.ts');
    expect(status).toBe(1);
  });

  it('refuses two files of the same bytes taken for one that moved', () => {
    // #1564's second review: a.json and b.json, alike, both now ../java-compat/a.json.
    const pair = (a: string, b: string) => `const A = '${a}';
const B = '${b}';
export function record() {
  return [A, B];
}
`;
    const { status, output } = check(
      {
        'service.ts': javaTrim,
        'tool.ts': pair('a.json', 'b.json'),
        'a.json': DATA,
        'b.json': DATA,
      },
      {
        '../java-compat/java-strings.ts': javaTrim,
        'tool.ts': pair('../java-compat/a.json', '../java-compat/a.json'),
        '../java-compat/a.json': DATA,
      },
      ['a.json', 'b.json']
    );
    expect(output).toContain('repathed: A, used by record in tool.ts');
    expect(output).toContain('rebound: B, used by record in tool.ts');
    expect(status).toBe(1);
  });

  it('reads each path from its own module, where the declaration moved to another', () => {
    // #1564's second review: no case had the two modules in different
    // directories. paths.ts's OUT is copied into java-compat, which the moved
    // record imports; content-node's copy stays, so nothing is missing. The
    // copy is a declaration no module had, so every run fails as added; what
    // is read here is whether OUT is repathed or rebound.
    const paths = (out: string) => `export const OUT = '${out}';\n`;
    const record = `import { OUT } from './paths.ts';
export function record() {
  return [OUT];
}
`;
    // Each run's base: OUT, and where its data file is.
    const run = (was: string, out: string, data: Files) =>
      check(
        { 'service.ts': record, 'paths.ts': paths(was), [was]: DATA },
        {
          '../java-compat/record.ts': record,
          '../java-compat/paths.ts': paths(out),
          'paths.ts': paths(was),
          ...data,
        },
        was in data ? [] : [was]
      );
    // The data stays: java-compat's copy reaches it from its own directory.
    const stays = run('charsets.json', '../content-node/charsets.json', { 'charsets.json': DATA });
    expect(stays.output).toContain('repathed: OUT in ../java-compat/record.ts');
    expect(stays.output).toContain('0 changed; 0 missing; 1 added; 0 rebound; 2 repathed');
    // The data moves from old/ beside the copy, so `./charsets.json` read from
    // content-node, or `old/charsets.json` read from java-compat, is no file.
    const goes = run('old/charsets.json', './charsets.json', {
      '../java-compat/charsets.json': DATA,
    });
    expect(goes.output).toContain('repathed: OUT in ../java-compat/record.ts');
    expect(goes.output).toContain('0 changed; 0 missing; 1 added; 0 rebound; 2 repathed');
  });

  it('reports a comment naming the new home as repathed too', () => {
    const { status, output } = moved(
      tool('charsets.json').replace('const OUT', '// In java-compat now.\nconst OUT'),
      { 'charsets.json': DATA }
    );
    expect(output).toContain('0 rebound; 1 repathed');
    expect(status).toBe(0);
  });

  it('still refuses as rebound a use edited beyond its strings', () => {
    // The reviewer's mutant of #1562: a condition flipped beside the path.
    const flipped = tool('../java-compat/charsets.json').replace('c.table', '!c.table');
    const { status, output } = moved(flipped);
    expect(output).toContain('1 rebound; 1 repathed');
    expect(output).toContain('rebound: charsets, used by record in tool.ts');
    expect(status).toBe(1);
  });

  it('reports a helper exported where it moved, which does not fail', () => {
    const { status, output } = check(
      {
        'service.ts': `function helper() {
  return 1;
}
export function serve() {
  return helper();
}
`,
      },
      {
        '../java-compat/x.ts': `export function helper() {
  return 1;
}
`,
        'server.ts': `import { helper } from '../java-compat/x.ts';
export function serve() {
  return helper();
}
`,
      }
    );
    expect(output).toContain('1 export changed');
    expect(output).toContain(
      'exported: helper (now in ../java-compat/x.ts; not exported in service.ts'
    );
    expect(status).toBe(0);
  });

  // A tool that stays, using a declaration edited in one way or another.
  const using = (declaration: string) => `${declaration}
export function answer() {
  return [VALUE];
}
`;
  const edited = (from: string, to: string) =>
    check(
      { 'service.ts': javaTrim, 'tool.ts': using(from) },
      { '../java-compat/java-strings.ts': javaTrim, 'tool.ts': using(to) }
    );

  it('refuses an answer’s text edited beside a move, which is no path', () => {
    const { status, output } = edited("const VALUE = 'Not found';", "const VALUE = 'Not Found';");
    expect(output).toContain('rebound: VALUE, used by answer in tool.ts');
    expect(status).toBe(1);
  });

  it('refuses a pattern’s text or an object key edited, which are no paths', () => {
    const pattern = edited(
      "const VALUE = new RegExp('^R-HSA-\\\\d+$');",
      "const VALUE = new RegExp('.*');"
    );
    expect(pattern.output).toContain('rebound: VALUE, used by answer in tool.ts');
    expect(pattern.status).toBe(1);
    const key = edited("const VALUE = { 'stId': 1 };", "const VALUE = { 'dbId': 1 };");
    expect(key.output).toContain('rebound: VALUE, used by answer in tool.ts');
    expect(key.status).toBe(1);
  });

  it('refuses text given a directory in front of it, or one taken away, unless it names a file', () => {
    // The periodic review of 31 Dec 2026 (b): `x/EUC-KR` ends in `/EUC-KR`, and
    // passed as repathed.
    // #1564's review added the rest: a `./` in front, a URL, an absolute path, a
    // dotted name that is no file here, and a path to another file of the name.
    const edits: [from: string, to: string][] = [
      ['EUC-KR', 'x/EUC-KR'],
      ['Not found', 'a/Not found'],
      ['text/plain', 'plain'],
      ['R-HSA-1.2', 'x/R-HSA-1.2'],
      ['x.json', 'Not found: x/x.json'],
      ['Not found: x/x.json', 'x.json'],
      ['EUC-KR', './EUC-KR'],
      ['text/plain', './text/plain'],
      ['example.com', 'https://example.com'],
      ['x.json', 'https://evil.test/x.json'],
      ['x.json', '/etc/x.json'],
      ['etc/x.json', '/etc/x.json'],
      ['/etc/x.json', 'etc/x.json'],
      ['a/x.json', 'a//x.json'],
      ['a.b', 'x/a.b'],
      ['java.lang', 'x/java.lang'],
      ['image/svg.xml', 'svg.xml'],
      ['./x.json', '../x.json'],
      ['x.json', 'C:x.json'],
    ];
    for (const [from, to] of edits) {
      const { status, output } = edited(`const VALUE = '${from}';`, `const VALUE = '${to}';`);
      expect(output, to).toContain('rebound: VALUE, used by answer in tool.ts');
      expect(status, to).toBe(1);
    }
    // The same file, written from the same module with a `./` or without.
    const file = edited("const VALUE = './x.json';", "const VALUE = 'x.json';");
    expect(file.output).toContain('0 rebound; 1 repathed');
    expect(file.status).toBe(0);
  });

  it('refuses a directive comment added, which tells a tool to look away', () => {
    const { status, output } = edited('const VALUE = 1;', '// @ts-ignore\nconst VALUE = 1;');
    expect(output).toContain('rebound: VALUE, used by answer in tool.ts');
    expect(status).toBe(1);
  });

  it('refuses a moved helper edited, though its old module imports it back', () => {
    // #1562's review, case 5c: this passed as "replaced".
    const { status, output } = check(
      {
        '../java-compat/x.ts': 'export function other() {\n  return 1;\n}\n',
        'service.ts': `function helper(s: string) {
  return s.trim();
}
export function serve(s: string) {
  return helper(s);
}
`,
      },
      {
        '../java-compat/x.ts': `export function other() {
  return 1;
}
export function helper(s: string) {
  return s.trimStart();
}
`,
        'service.ts': `import { helper } from '../java-compat/x.ts';
export function serve(s: string) {
  return helper(s);
}
`,
      }
    );
    expect(output).toContain('changed: helper');
    expect(output).not.toContain('replaced');
    expect(status).toBe(1);
  });

  // A copy in a tool of a helper java-compat already had at the base.
  const shared = `export function javaJson(value: unknown) {
  return JSON.stringify(value);
}
`;
  const replacing = (copy: string) =>
    check(
      {
        'service.ts': javaTrim,
        '../java-compat/java-json.ts': shared,
        'tool.ts': `${copy}
export function get(value: unknown) {
  return javaJson(value);
}
`,
      },
      {
        '../java-compat/java-strings.ts': javaTrim,
        '../java-compat/java-json.ts': shared,
        'tool.ts': `import { javaJson } from '../java-compat/java-json.ts';
export function get(value: unknown) {
  return javaJson(value);
}
`,
      }
    );

  it('passes a copy given up for the same shared text as a move into that module', () => {
    const { status, output } = replacing(shared.replace('export ', ''));
    expect(output).toContain('moved 2 declarations');
    expect(output).toContain('0 changed; 0 missing; 0 added; 0 rebound');
    expect(status).toBe(0);
  });

  it('refuses a copy given up for a shared one of another text', () => {
    const { status, output } = replacing(
      'const javaJson = (value: unknown) => JSON.stringify(value);'
    );
    expect(output).toContain(
      'changed: javaJson in tool.ts replaced by its import from ../java-compat/java-json.ts, whose text differs'
    );
    expect(status).toBe(1);
  });

  it('refuses a copy given up for a package’s export of that name', () => {
    const { status, output } = check(
      {
        'service.ts': javaTrim,
        '../java-compat/fmt.ts': 'export function format(x: unknown) {\n  return `${x}`;\n}\n',
        'tool.ts': `const format = (x: unknown) => String(x);
export function show(x: unknown) {
  return format(x);
}
`,
      },
      {
        '../java-compat/java-strings.ts': javaTrim,
        '../java-compat/fmt.ts': 'export function format(x: unknown) {\n  return `${x}`;\n}\n',
        'tool.ts': `import { format } from 'node:util';
export function show(x: unknown) {
  return format(x);
}
`,
      }
    );
    expect(output).toContain('changed: format');
    expect(status).toBe(1);
  });
});
