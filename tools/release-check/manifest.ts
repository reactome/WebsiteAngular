// The release manifest (specs/035 contracts/release-manifest.md, data-model.md):
// what the pipeline tells a server to fetch for a release. Written by Jenkins to
// `<release prefix>/<NN>/website/manifest-<target>.json`; read by the deploy
// script's `check` and `stage`, which download each file it names, check its
// size and SHA-256, and only then unpack it.
//
// The manifest is the one thing a server takes from the pipeline besides
// `<release> <step>`, and the deploy key has no other power (research R4), so
// it is read as hostile: every field is checked, none may be missing or added,
// and a key must lie under the release's own prefix, which the server knows
// from its own settings, never from the manifest. A manifest naming a file in
// another release's folder, or anywhere else the server can read, is refused
// before anything is fetched.
//
//     node tools/release-check/manifest.ts write --release 99 --target dev \
//       --commit <40 hex> --prefix <release prefix> --listing <listing.json> \
//       --file solr-index=<key> --file analysis-data=<key> \
//       --file analysis-experiments=<key> --file release-files=<key> \
//       --created-by <run number> [--image-tag <tag>]
//     node tools/release-check/manifest.ts validate <manifest.json> \
//       --release 99 --target dev --prefix <release prefix>
//
// The listing is the files' S3 listing as the pipeline gathers it: a JSON array
// of `{ "key", "bytes", "sha256" }`, the SHA-256 in lower-case hex. Each exits 1
// naming every problem with what it reads, 2 on a usage error.
//
// The `validate` command takes only the manifest as `write` writes it, byte for
// byte, and prints it again on success: JSON.parse reads `99.0` as 99 and keeps
// the last of two keys of one name, so the text a server reads after this check
// (with jq, say) could differ from what was checked. The deploy script (T009)
// is to run the command and use what it prints, and nothing else; the exported
// function checks the parsed value only.
import { readFileSync } from 'node:fs';

/** The files a release's servers need, each named once in every manifest. */
export const FILE_NAMES = [
  'solr-index',
  'analysis-data',
  'analysis-experiments',
  'release-files',
] as const;
type FileName = (typeof FILE_NAMES)[number];

const TARGETS = ['dev', 'production'] as const;
type Target = (typeof TARGETS)[number];

interface ManifestFile {
  name: FileName;
  /** The object's key in S3, under the release's prefix. */
  key: string;
  bytes: number;
  /** Lower-case hex. */
  sha256: string;
}

export interface Manifest {
  schema: 1;
  release: number;
  target: Target;
  commit: string;
  /** dev: the commit id; production: `Release<NN>`. */
  imageTag: string;
  files: ManifestFile[];
  /** The Jenkins run's number: never a person's name. */
  createdBy: string;
}

/** One object of the files' S3 listing. */
export interface Listed {
  key: string;
  bytes: number;
  sha256: string;
}

const MANIFEST_FIELDS = ['schema', 'release', 'target', 'commit', 'imageTag', 'files', 'createdBy'];
const FILE_FIELDS = ['name', 'key', 'bytes', 'sha256'];
const RELEASE = /^[1-9][0-9]{0,3}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const RUN = /^[1-9][0-9]*$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The image tag a target runs a release at (data-model.md). */
function imageTagFor(target: Target, release: number, commit: string): string {
  return target === 'dev' ? commit : `Release${release}`;
}

/** The folder a release's keys must lie under: the prefix, the release, a slash. */
function folderOf(prefix: string, release: number): string {
  return `${prefix.replace(/\/+$/, '')}/${release}/`;
}

/** What is wrong with a key for release `release` under `prefix`, or null. */
function keyProblem(key: string, prefix: string, release: number): string | null {
  const folder = folderOf(prefix, release);
  if (!key.startsWith(folder)) return `is not under the release's prefix (${folder})`;
  // S3 keeps a key as it is, but a server writes each file under its own name and
  // passes it to commands: letters, digits and `._-` only, no part empty, `.`,
  // `..` or starting with `-`, so nothing climbs out of a folder, hides in one
  // (a look-alike or invisible character), or is read as an option or by a shell.
  if (!/^[A-Za-z0-9._/-]+$/.test(key)) return 'has a character other than A-Z, a-z, 0-9 and ._/-';
  if (key.split('/').some((part) => part === '' || part === '.' || part === '..'))
    return 'has an empty, `.` or `..` part';
  if (key.split('/').some((part) => part.startsWith('-'))) return 'has a part starting with `-`';
  return null;
}

/** Which fields `value` lacks, and which it has that it should not, as problems. */
function fieldProblems(where: string, value: Record<string, unknown>, fields: string[]): string[] {
  const problems = fields
    .filter((field) => !(field in value))
    .map((field) => `${where}: no ${field}`);
  for (const field of Object.keys(value))
    if (!fields.includes(field)) problems.push(`${where}: unknown field ${field}`);
  return problems;
}

/** What a server is checking the manifest for, from its own request and settings. */
export interface Expected {
  release: number;
  target: Target;
  prefix: string;
}

/**
 * Every problem with `value` as the manifest for `expected`; none when it is
 * one. Read as hostile: nothing in it is trusted until this says so.
 */
export function validate(value: unknown, expected: Expected): string[] {
  // The server's own setting: without it every key would be "under" nothing.
  if (!/^[^/\s]/.test(expected.prefix)) return ['no release prefix to check the keys against'];
  if (!isRecord(value)) return ['the manifest is not a JSON object'];
  const problems = fieldProblems('the manifest', value, MANIFEST_FIELDS);
  if ('schema' in value && value['schema'] !== 1) problems.push('schema is not 1');

  const release = value['release'];
  const releaseOk = typeof release === 'number' && RELEASE.test(String(release));
  if ('release' in value && !releaseOk) problems.push('release is not a release number');
  else if (releaseOk && release !== expected.release)
    problems.push(`release is ${release}, not ${expected.release}`);

  const target = value['target'];
  if ('target' in value && !TARGETS.includes(target as Target))
    problems.push('target is neither dev nor production');
  else if ('target' in value && target !== expected.target)
    problems.push(`target is ${String(target)}, not ${expected.target}`);

  const commit = value['commit'];
  const commitOk = typeof commit === 'string' && COMMIT.test(commit);
  if ('commit' in value && !commitOk) problems.push('commit is not 40 lower-case hex characters');

  if ('imageTag' in value && commitOk) {
    const wanted = imageTagFor(expected.target, expected.release, commit);
    if (value['imageTag'] !== wanted)
      problems.push(`imageTag is ${String(value['imageTag'])}, not ${wanted}`);
  }

  const createdBy = value['createdBy'];
  if ('createdBy' in value && !(typeof createdBy === 'string' && RUN.test(createdBy)))
    problems.push('createdBy is not a run number');

  if ('files' in value) {
    const files = value['files'];
    if (!Array.isArray(files)) problems.push('files is not a list');
    else problems.push(...fileProblems(files, expected));
  }
  return problems;
}

function fileProblems(files: unknown[], expected: Expected): string[] {
  const problems: string[] = [];
  const seen = new Map<string, number>();
  const keys = new Set<string>();
  files.forEach((file, index) => {
    const where = `files[${index}]`;
    if (!isRecord(file)) {
      problems.push(`${where}: not an object`);
      return;
    }
    problems.push(...fieldProblems(where, file, FILE_FIELDS));
    const name = file['name'];
    if ('name' in file && !FILE_NAMES.includes(name as FileName))
      problems.push(`${where}: unknown name ${String(name)}`);
    else if (typeof name === 'string') seen.set(name, (seen.get(name) ?? 0) + 1);
    const key = file['key'];
    if ('key' in file) {
      const problem =
        typeof key === 'string'
          ? keyProblem(key, expected.prefix, expected.release)
          : 'is not text';
      if (problem) problems.push(`${where}: key ${problem}`);
      // Each file is a different object: one key named twice is a mistake.
      if (typeof key === 'string' && keys.has(key)) problems.push(`${where}: key named twice`);
      if (typeof key === 'string') keys.add(key);
    }
    const bytes = file['bytes'];
    if ('bytes' in file && !(Number.isSafeInteger(bytes) && (bytes as number) > 0))
      problems.push(`${where}: bytes is not a positive whole number`);
    const sha256 = file['sha256'];
    if ('sha256' in file && !(typeof sha256 === 'string' && SHA256.test(sha256)))
      problems.push(`${where}: sha256 is not 64 lower-case hex characters`);
  });
  for (const name of FILE_NAMES) {
    const count = seen.get(name) ?? 0;
    if (count === 0) problems.push(`files: no ${name}`);
    else if (count > 1) problems.push(`files: ${name} ${count} times`);
  }
  return problems;
}

/** What the pipeline knows when it writes a manifest. */
export interface Inputs {
  release: number;
  target: Target;
  commit: string;
  /** Defaults to the target's (imageTagFor); given, it must be that. */
  imageTag?: string;
  prefix: string;
  /** Which object of the listing is which file. */
  keys: Record<FileName, string>;
  listing: Listed[];
  createdBy: string;
}

/**
 * The manifest for `inputs`, each file's size and SHA-256 taken from the
 * listing; or the problems that stop it, checked as a server will check it.
 */
export function write(inputs: Inputs): { manifest: Manifest } | { problems: string[] } {
  const problems: string[] = [];
  const files: ManifestFile[] = FILE_NAMES.map((name) => {
    const key = inputs.keys[name];
    const listed = inputs.listing.filter((object) => object.key === key);
    if (listed.length !== 1)
      problems.push(
        `${name}: ${key} is ${listed.length ? `listed ${listed.length} times` : 'not in the listing'}`
      );
    const [object] = listed;
    return { name, key, bytes: object?.bytes ?? 0, sha256: object?.sha256 ?? '' };
  });
  const manifest: Manifest = {
    schema: 1,
    release: inputs.release,
    target: inputs.target,
    commit: inputs.commit,
    imageTag: inputs.imageTag ?? imageTagFor(inputs.target, inputs.release, inputs.commit),
    files,
    createdBy: inputs.createdBy,
  };
  if (problems.length) return { problems };
  const invalid = validate(manifest, inputs);
  return invalid.length ? { problems: invalid } : { manifest };
}

/** The listing file's objects: `{ key, bytes, sha256 }` each, nothing else taken. */
function parseListing(value: unknown): Listed[] {
  if (!Array.isArray(value)) throw new Error('the listing is not a JSON array');
  return value.map((object, index) => {
    if (
      !isRecord(object) ||
      typeof object['key'] !== 'string' ||
      typeof object['bytes'] !== 'number' ||
      typeof object['sha256'] !== 'string'
    )
      throw new Error(`listing[${index}] is not { key, bytes, sha256 }`);
    return { key: object['key'], bytes: object['bytes'], sha256: object['sha256'] };
  });
}

/** Refuses an option not in `known`, an option without its value, or a stray word. */
function only(args: string[], known: string[], positional: number): void {
  let words = 0;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? '';
    if (!arg.startsWith('--')) {
      if (++words > positional) usage(`unexpected ${arg}`);
      continue;
    }
    if (!known.includes(arg.slice(2))) usage(`unknown option ${arg}`);
    const value = args[index + 1];
    if (value === undefined || value.startsWith('--')) usage(`${arg} has no value`);
    index++;
  }
}

/** Every value given for `--name`, in order. */
function options(args: string[], name: string): string[] {
  return args.flatMap((arg, index) =>
    arg === `--${name}` && index + 1 < args.length ? [args[index + 1] ?? ''] : []
  );
}

function usage(message: string): never {
  console.error(`manifest: ${message}`);
  process.exit(2);
}

function one(args: string[], name: string): string {
  const [value, ...more] = options(args, name);
  if (value === undefined || more.length) usage(`--${name} must be given once`);
  return value;
}

function release(args: string[]): number {
  const value = one(args, 'release');
  if (!RELEASE.test(value)) usage(`--release ${value} is not a release number`);
  return Number(value);
}

function target(args: string[]): Target {
  const value = one(args, 'target');
  if (!TARGETS.includes(value as Target)) usage(`--target ${value} is neither dev nor production`);
  return value as Target;
}

function fail(problems: string[]): never {
  for (const problem of problems) console.error(`manifest: ${problem}`);
  process.exit(1);
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'write') {
    only(
      args,
      ['release', 'target', 'commit', 'image-tag', 'prefix', 'listing', 'file', 'created-by'],
      0
    );
    const keys: Partial<Record<FileName, string>> = {};
    for (const pair of options(args, 'file')) {
      if (!pair.includes('=')) usage(`--file ${pair}: not <name>=<key>`);
      const [name = '', key = ''] = pair.split(/=(.*)/s);
      if (!FILE_NAMES.includes(name as FileName))
        usage(`--file ${name}: not one of ${FILE_NAMES.join(', ')}`);
      if (keys[name as FileName] !== undefined) usage(`--file ${name} given twice`);
      keys[name as FileName] = key;
    }
    const missing = FILE_NAMES.filter((name) => keys[name] === undefined);
    if (missing.length) usage(`no --file for ${missing.join(', ')}`);
    // The options' presence, the release and the target before the listing is
    // read, so each is a usage error (exit 2); the other values' form is the
    // manifest's, checked with it (exit 1).
    const given = {
      release: release(args),
      target: target(args),
      commit: one(args, 'commit'),
      prefix: one(args, 'prefix'),
      createdBy: one(args, 'created-by'),
      listingFile: one(args, 'listing'),
    };
    const [imageTag, ...moreTags] = options(args, 'image-tag');
    if (moreTags.length) usage('--image-tag must be given at most once');
    let listing: Listed[];
    try {
      listing = parseListing(JSON.parse(readFileSync(given.listingFile, 'utf8')));
    } catch (error) {
      fail([error instanceof Error ? error.message : String(error)]);
    }
    const result = write({
      release: given.release,
      target: given.target,
      commit: given.commit,
      ...(imageTag === undefined ? {} : { imageTag }),
      prefix: given.prefix,
      keys: keys as Record<FileName, string>,
      listing,
      createdBy: given.createdBy,
    });
    if ('problems' in result) fail(result.problems);
    process.stdout.write(`${JSON.stringify(result.manifest, null, 2)}\n`);
  } else if (command === 'validate') {
    const [file] = args;
    if (file === undefined || file.startsWith('--')) usage('validate <manifest.json> ...');
    only(args.slice(1), ['release', 'target', 'prefix'], 0);
    const expected = { release: release(args), target: target(args), prefix: one(args, 'prefix') };
    let text = '';
    let value: unknown;
    try {
      text = readFileSync(file, 'utf8');
      value = JSON.parse(text);
    } catch (error) {
      fail([`${file}: ${error instanceof Error ? error.message : String(error)}`]);
    }
    const problems = validate(value, expected);
    if (problems.length) fail(problems);
    const canonical = `${JSON.stringify(value, null, 2)}\n`;
    if (text !== canonical)
      fail([`${file} is not as written (a key twice, a number written otherwise, or reformatted)`]);
    process.stdout.write(canonical);
    console.error(`manifest: ${file} is release ${expected.release}'s for ${expected.target}`);
  } else {
    usage('write ... | validate <manifest.json> ...');
  }
}
