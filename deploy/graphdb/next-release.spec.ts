import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  existsSync,
  linkSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * The release switch (deploy/graphdb/next-release.sh), run with stand-ins for
 * every command that would touch the host: each logs its arguments, and answers
 * as the case asks. What is checked is the order of what it would do, and that
 * it goes back by itself when the new release does not come up.
 */
const scratch = mkdtempSync(join(tmpdir(), 'next-release-'));
const bin = join(scratch, 'bin');
mkdirSync(bin);
const log = join(scratch, 'calls.log');
const credentials = join(scratch, 'content-node.env');
writeFileSync(credentials, 'NEO4J_USER=neo4j\n');

const stubs: Record<string, string> = {
  id: 'echo "${STUB_UID:-0}"',
  getent: `echo "user:x:1000:1000::${scratch}:/bin/bash"`,
  sleep: 'true',
  journalctl:
    '[ "${STUB_WRITES:-0}" = 1 ] && echo "Server at localhost:7687 no longer accepts writes" || true',
  ss: '[ "${STUB_PORT:-1}" = 1 ] && echo "LISTEN 0 4096 127.0.0.1:7687" || true',
  find: 'true',
  df: 'case "$*" in *-k*) printf "Avail\\n%s\\n" "${STUB_FREE_KB:-9000000}";; *) printf "Avail\\n9G\\n";; esac',
  systemctl: `case "$1 $2" in "is-active "*) case "$*" in *tomcat*) [ "\${STUB_TOMCAT_ACTIVE:-1}" = 1 ];; *) [ "\${STUB_NEO4J_ACTIVE:-1}" = 1 ] && [ ! -f "${scratch}/host-stopped" ];; esac;; "restart tomcat9") [ "\${STUB_INT_ON_TOMCAT:-0}" = 1 ] && kill -INT $PPID; [ -n "\${STUB_NEW_TOMCAT_LINE:-}" ] && echo "$STUB_NEW_TOMCAT_LINE" >> "${scratch}/tomcat/catalina.out"; [ "\${STUB_TOMCAT_FAIL:-0}" != 1 ];; "stop neo4j") [ "\${STUB_INT_ON_STOP:-0}" = 1 ] && kill -INT $PPID; [ "\${STUB_STOP_FAIL:-0}" != 1 ];; "start neo4j") [ "\${STUB_INT_ON_START:-0}" = 1 ] && kill -INT $PPID; [ "\${STUB_HOST_START_FAIL:-0}" != 1 ];; *) true;; esac`,
  curl: `url="\${@: -1}"
case "$url" in
  *:"\${STUB_CN_PORT:-4400}"/ContentService/data/database/version)
    if [ "\${STUB_CN:-99}" = null ]; then printf '{"code":500,"reason":"Internal Server Error"}'; else printf '%s' "\${STUB_CN:-99}"; fi;;
  *:"\${STUB_CN_PORT:-4400}"/health)
    live=''; [ -z "\${STUB_CN_LIVE:-}" ] || live=",\\"live\\":{\\"release\\":\\"$STUB_CN_LIVE\\"}"
    printf '{"release":"%s"%s}' "\${STUB_CN_HEALTH:-\${STUB_CN:-99}}" "$live";;
  *:"\${STUB_JL_PORT:-4360}"/health)
    nested=''; [ -z "\${STUB_JL_NESTED:-}" ] || nested=",\\"build\\":{\\"x\\":1,\\"release\\":\\"$STUB_JL_NESTED\\",\\"y\\":2}"
    printf '{"ok":true,"release":"%s"%s}' "\${STUB_JL:-99}" "$nested";;
  *ContentService*) printf '%s' "\${STUB_CS:-99}";;
  *AnalysisService*) printf '%s' "\${STUB_AS:-99}";;
esac`,
  // What compose is given besides its arguments: the project and the credentials file.
  // A service compose stops stays stopped (in stopped/) until compose starts it again.
  // Another project's graph container (STUB_OTHER names the project): running until the
  // script stops it (other-stopped), unless STUB_OTHER_RUNNING=0; on release 98.
  docker: `if [ -n "\${STUB_OTHER:-}" ]; then case " $* " in *" \${STUB_OTHER}-graphdb-1 "*)
  running=true; { [ -f "${scratch}/other-stopped" ] || [ "\${STUB_OTHER_RUNNING:-1}" != 1 ]; } && running=false
  if [ -f "${scratch}/other-stopping" ] && [ "$1" = inspect ]; then n=$(cat "${scratch}/other-stopping"); if [ "$n" -gt 0 ]; then echo $((n - 1)) > "${scratch}/other-stopping"; else running=false; fi; fi
  [ -f "${scratch}/other-removed" ] && [ "$1" = inspect ] && exit 1
  case "$1" in
    inspect) case "$*" in *Config.Image*State.Running*) echo "reactome/graphdb_readonly:Release98 $running";; *State.Running*) echo "$running";; *Config.Image*) echo reactome/graphdb_readonly:Release98;; *State.Status*) echo status;; *Mounts*) echo "\${STUB_OTHER}_graphdb-release98";; esac; exit 0;;
    stop) [ "\${STUB_OTHER_STOP_FAIL:-0}" = 1 ] && exit 1
      # Interrupted while the graph shuts down: it still runs for two more looks.
      if [ "\${STUB_OTHER_STOP_INT:-0}" = 1 ]; then echo 2 > "${scratch}/other-stopping"; kill -INT $PPID; exit 130; fi
      touch "${scratch}/other-stopped"; exit 0;;
    start) [ "\${STUB_OTHER_START_FAIL:-0}" = 1 ] && exit 1; rm -f "${scratch}/other-stopped"; exit 0;;
    logs) echo "Started."; exit 0;;
    rm) touch "${scratch}/other-removed"; exit 0;;
  esac;; esac; fi
if [ "$1" = compose ]; then case "$*" in *" stop "*) for s in \${@: -1}; do touch "${scratch}/stopped/$s"; done;; *" up -d "*|*" restart "*) for s in "$@"; do rm -f "${scratch}/stopped/$s"; done;; esac; fi
[ "$1" = compose ] && echo "compose project=\${COMPOSE_PROJECT_NAME:-} credentials=\${CONTENT_NODE_ENV_FILE:-}" >> "${log}"
# A service STUB_STOPPED names exists but is not running.
# A service STUB_ABSENT names has no container; the graph's running state is the graph's.
if [ "$1" = inspect ]; then for absent in \${STUB_ABSENT:-}; do case "$*" in *"-$absent-1"*) exit 1;; esac; done; for stopped in \${STUB_STOPPED:-} $(ls "${scratch}/stopped" 2>/dev/null); do case "$*" in *State.Running*"-$stopped-1"*) echo false; exit 0;; esac; done; case "$*" in *State.Running*-graphdb-1*) ;; *nginx-1*) ;; *Config.Image*) ;; *State.Running*) echo true; exit 0;; esac; fi
case "$1" in
  inspect) case "$*" in *nginx-1*) echo "\${STUB_NGINX_RUNNING:-true}";; *Mounts*) echo "\${STUB_MOUNTS:-websiteangular_graphdb-release99}";; *Config.Image*State.Running*) if [ -f "${scratch}/replaced" ]; then echo "reactome/graphdb_readonly:Release99 false"; else echo "\${STUB_SERVING:-local-test/graphdb:Release98-community} \${STUB_GRAPH_RUNNING:-true}"; fi;; *State.Running*) if [ -f "${scratch}/prevup" ] && [ "\${STUB_PREV_DIES:-0}" = 1 ]; then echo false; else echo "\${STUB_GRAPH_RUNNING:-true}"; fi;; *Health.Status*) echo "\${STUB_HEALTH:-healthy}";; *Config.Image*graphdb-1*) echo "\${STUB_SERVING:-local-test/graphdb:Release98-community}";; *Config.Image*) echo service-image;; *) echo "image running";; esac;;
  logs) case "$*" in *--since*) [ -f "${scratch}/prevup" ] && [ "\${STUB_PREV_DIES:-0}" = 1 ] && { echo starting; exit 0; }; [ "\${STUB_HUP_ON_WAIT:-0}" = 1 ] && { kill -HUP $PPID; echo starting; exit 0; }; [ "\${STUB_GRAPH_STARTED:-1}" = 1 ] && echo "Started." || echo "starting";; *) echo "Started.";; esac;;
  run) case "$*" in *"test -f"*) [ "\${STUB_MARKER_ERROR:-0}" = 1 ] && exit 125; [ "\${STUB_FILLED:-1}" = 1 ] && echo yes || echo no;; *:/cache*) [ "\${STUB_RUN_FAIL:-0}" = 1 ] && exit 1 || true;; *) [ "\${STUB_INT_ON_FILL:-0}" = 1 ] && kill -INT $PPID; [ "\${STUB_FILL_FAIL:-0}" = 1 ] && exit 1 || true;; esac;;
  compose) [ "\${STUB_COMPOSE_FAIL:-0}" = 1 ] && exit 1; case "$*" in *"exec -T nginx nginx -t"*) [ "\${STUB_NGINX_T_FAIL:-0}" = 1 ] && { echo "nginx: [emerg] stand-in failure"; exit 1; }; true;; *"-f docker-compose.yml -f"*"up -d --no-build graphdb"*) touch "${scratch}/prevup"; [ "\${STUB_PREV_UP_FAIL:-0}" != 1 ];; *"stop graphdb"*) [ "\${STUB_GRAPH_STOP_FAIL:-0}" != 1 ];; *"up -d graphdb"*) if [ "\${STUB_UP_FAIL:-0}" = 1 ]; then [ "\${STUB_UP_REPLACES:-1}" = 1 ] && touch "${scratch}/replaced"; exit 1; fi; true;; *"restart content-node"*) [ "\${STUB_CN_RESTART_FAIL:-0}" != 1 ];; *) true;; esac;;
  volume) case "$2" in rm) touch "${scratch}/removed";; inspect) case "$3" in *release99) [ "\${STUB_VOLUME:-0}" = 1 ] && [ ! -f "${scratch}/removed" ];; *) [ "\${STUB_PREV_VOLUME:-1}" = 1 ];; esac;; ls) [ "\${STUB_OTHER_VOLUMES:-1}" = 1 ] && { echo websiteangular_graphdb-release98-community; echo websiteangular_graphdb-release99; }; echo candidate_graphdb-release98; echo candidate_graphdb-release99;; *) true;; esac;;
  image) [ "\${STUB_PREV_IMAGE:-1}" = 1 ];;
  ps) case "$*" in *com.docker.compose.project*) [ -n "\${STUB_GRAPH_PROJECTS:-}" ] && printf '%s\\n' $STUB_GRAPH_PROJECTS;; *com.docker.compose.service=graphdb*) [ -n "\${STUB_VOLUME_USERS:-}" ] && echo "$STUB_VOLUME_USERS";; esac; true;;
  images) echo public.ecr.aws/reactome/graphdb:Release99; echo local-test/graphdb:Release98-community;;
  *) true;;
esac`,
};
for (const [name, body] of Object.entries(stubs))
  writeFileSync(join(bin, name), `#!/bin/bash\necho "${name} $*" >> "${log}"\n${body}\n`, {
    mode: 0o755,
  });

/**
 * A checkout named `name` holding the script and the compose file, as links: compose
 * names a project after its checkout's folder, and so does the script.
 */
function checkout(name: string): string {
  const root = join(scratch, 'checkouts', name);
  if (!existsSync(root)) {
    mkdirSync(join(root, 'deploy/graphdb'), { recursive: true });
    symlinkSync(join(__dirname, 'next-release.sh'), join(root, 'deploy/graphdb/next-release.sh'));
    symlinkSync(join(__dirname, '../../docker-compose.yml'), join(root, 'docker-compose.yml'));
  }
  return join(root, 'deploy/graphdb/next-release.sh');
}

function run(
  command: string,
  env: Record<string, string> = {},
  before?: string,
  deadTerminal = false,
  setup?: () => void
) {
  writeFileSync(log, '');
  rmSync(join(scratch, 'state'), { force: true });
  rmSync(join(scratch, 'state.running'), { force: true });
  rmSync(join(scratch, 'stopped'), { recursive: true, force: true });
  mkdirSync(join(scratch, 'stopped'));
  rmSync(join(scratch, 'replaced'), { force: true });
  rmSync(join(scratch, 'old-state'), { force: true });
  rmSync(join(scratch, 'prevup'), { force: true });
  rmSync(join(scratch, 'other-stopped'), { force: true });
  rmSync(join(scratch, 'other-removed'), { force: true });
  rmSync(join(scratch, 'other-stopping'), { force: true });
  rmSync(join(scratch, 'state.taken'), { force: true });
  rmSync(join(scratch, 'state.release98.yml'), { recursive: true, force: true });
  rmSync(join(scratch, 'removed'), { force: true });
  rmSync(join(scratch, 'elsewhere'), { force: true });
  rmSync(join(scratch, 'state.new'), { recursive: true, force: true });
  rmSync(join(scratch, 'tomcat'), { recursive: true, force: true });
  mkdirSync(join(scratch, 'tomcat'));
  if (before !== undefined) writeFileSync(join(scratch, 'state'), before);
  setup?.();
  // Beta's checkout's folder, unless a case names another (CHECKOUT, not given to the script).
  const { CHECKOUT = 'WebsiteAngular', ...given } = env;
  const result = spawnSync('bash', [checkout(CHECKOUT), command], {
    env: {
      PATH: `${bin}:/usr/bin:/bin`,
      SUDO_USER: 'user',
      CONTENT_NODE_ENV_FILE: credentials,
      NEXT_RELEASE_STATE: join(scratch, 'state'),
      NEXT_RELEASE_OLD_STATE: join(scratch, 'old-state'),
      // Never the checkout's own .env, which on a server names its real folder.
      NEXT_RELEASE_COMPOSE_ENV: join(scratch, 'no.env'),
      TOMCAT_LOGS: join(scratch, 'tomcat'),
      GRAPH_WAIT: '10',
      SERVICE_WAIT: '10',
      ...given,
    },
    encoding: 'utf8',
    // A dropped connection: every write to the terminal fails.
    ...(deadTerminal ? { stdio: ['ignore', openSync('/dev/full', 'w'), 'pipe'] } : {}),
  });
  const calls = readFileSync(log, 'utf8')
    .split('\n')
    .filter(
      (line) => /^(docker|systemctl) /.test(line) && !/ (inspect|logs|is-active) /.test(line)
    );
  let state = '';
  try {
    state = readFileSync(join(scratch, 'state'), 'utf8').trim();
  } catch {
    // no record written
  }
  return { ...result, calls, state, raw: readFileSync(log, 'utf8') };
}

/** The position of the first call matching `pattern`, failing the test if there is none. */
function at(calls: string[], pattern: RegExp): number {
  const index = calls.findIndex((call) => pattern.test(call));
  expect(index, `no call matching ${pattern}:\n${calls.join('\n')}`).toBeGreaterThanOrEqual(0);
  return index;
}

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe('the release switch', () => {
  it('moves to the release compose names, then restarts and clears each holder, in order', () => {
    const { status, calls, stdout } = run('switch');
    expect(status, stdout).toBe(0);
    const order = [
      /^docker compose build --pull graphdb/,
      /^docker volume create .*websiteangular_graphdb-release99/,
      /^docker run --rm --entrypoint sh -v websiteangular_graphdb-release99:\/var\/lib\/neo4j\/data .* -c touch/,
      /^systemctl stop neo4j/,
      /^systemctl disable neo4j/,
      /^docker compose up -d graphdb/,
      /^docker compose restart content-node/,
      /^docker compose stop java-library/,
      /^docker run .*websiteangular_java-library-cache:\/cache/,
      /^docker compose up -d java-library/,
      /^docker compose stop render/,
      /^docker run .*websiteangular_render-cache:\/cache/,
      /^docker compose up -d render/,
      /^systemctl restart tomcat9/,
    ].map((pattern) => at(calls, pattern));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(stdout).toMatch(/Done: release 99/);
    expect(stdout).toMatch(/Purge the edge cache by prefix \/ContentService\//);
  });

  it('goes back to the host database when the graph does not start', () => {
    const { status, calls, stdout } = run('switch', {
      STUB_GRAPH_STARTED: '0',
      STUB_GRAPH_RUNNING: 'false',
    });
    expect(status).toBe(1);
    expect(stdout).toMatch(/the graph did not start/);
    expect(at(calls, /^systemctl start neo4j/)).toBeGreaterThan(
      at(calls, /^docker compose stop graphdb/)
    );
    expect(calls.some((call) => /tomcat9/.test(call) && /restart/.test(call))).toBe(true);
  });

  it('goes back when the graph cannot even be started, after the host database stopped', () => {
    const { status, calls } = run('switch', { STUB_UP_FAIL: '1' });
    expect(status).toBe(1);
    expect(at(calls, /^systemctl start neo4j/)).toBeGreaterThan(at(calls, /^systemctl stop neo4j/));
    at(calls, /^systemctl restart tomcat9/);
  });

  it('finishes a rollback that a second Ctrl-C arrives in', () => {
    const { status, calls } = run('switch', { STUB_UP_FAIL: '1', STUB_INT_ON_START: '1' });
    expect(status).toBe(1);
    const start = at(calls, /^systemctl start neo4j/);
    expect(at(calls.slice(start), /^docker compose restart content-node$/)).toBeGreaterThan(0);
    expect(at(calls.slice(start), /^systemctl restart tomcat9/)).toBeGreaterThan(0);
  });

  it('goes back on a hang-up while the graph starts, even with the terminal gone', () => {
    const { status, calls } = run('switch', { STUB_HUP_ON_WAIT: '1' }, undefined, true);
    expect(status).toBe(130);
    expect(at(calls, /^systemctl start neo4j/)).toBeGreaterThan(at(calls, /^systemctl stop neo4j/));
  });

  it('removes the new volume when interrupted while filling it, before anything is stopped', () => {
    const { status, calls } = run('switch', { STUB_INT_ON_FILL: '1' });
    expect(status).toBe(130);
    at(calls, /^docker volume rm websiteangular_graphdb-release99/);
    expect(calls.some((call) => /^systemctl stop neo4j/.test(call))).toBe(false);
  });

  it('switches as usual when the release image runs but the host database also serves', () => {
    const { status, calls } = run('switch', {
      STUB_SERVING: 'reactome/graphdb_readonly:Release99',
    });
    expect(status).toBe(0);
    at(calls, /^systemctl stop neo4j/);
  });

  it("switches as usual when the release image runs on another release's volume", () => {
    const { status, calls } = run('switch', {
      STUB_NEO4J_ACTIVE: '0',
      STUB_SERVING: 'reactome/graphdb_readonly:Release99',
      STUB_MOUNTS: 'websiteangular_graphdb-release98',
    });
    expect(status).toBe(0);
    at(calls, /^docker compose up -d graphdb/);
  });

  it("records the release that served, going from one release's image to the next", () => {
    const { status, state } = run('switch', {
      STUB_NEO4J_ACTIVE: '0',
      STUB_SERVING: 'reactome/graphdb_readonly:Release98',
      STUB_MOUNTS: 'websiteangular_graphdb-release98',
    });
    expect(status).toBe(0);
    expect(state).toBe('host_neo4j=inactive\nprevious_release=98');
  });

  it("goes back to the previous release's image and volume when the new one does not start", () => {
    const { status, calls, stdout } = run('switch', {
      STUB_NEO4J_ACTIVE: '0',
      STUB_SERVING: 'reactome/graphdb_readonly:Release98',
      STUB_MOUNTS: 'websiteangular_graphdb-release98',
      STUB_UP_FAIL: '1',
    });
    expect(status).toBe(1);
    const back = at(
      calls,
      /^docker compose -f docker-compose\.yml -f .*\.release98\.yml up -d --no-build graphdb/
    );
    expect(at(calls.slice(back), /^docker compose restart content-node$/)).toBeGreaterThan(0);
    expect(at(calls.slice(back), /^systemctl restart tomcat9/)).toBeGreaterThan(0);
    expect(stdout).toMatch(/release 98 serves again; docker-compose\.yml still names 99/);
    const override = readFileSync(join(scratch, 'state.release98.yml'), 'utf8');
    expect(override).toMatch(/image: reactome\/graphdb_readonly:Release98/);
    expect(override).toMatch(/- graphdb-release98:\/var\/lib\/neo4j\/data/);
  });

  it("says so, and changes nothing more, when the previous release's image is gone", () => {
    const { status, calls, stdout } = run('switch', {
      STUB_NEO4J_ACTIVE: '0',
      STUB_SERVING: 'reactome/graphdb_readonly:Release98',
      STUB_MOUNTS: 'websiteangular_graphdb-release98',
      STUB_UP_FAIL: '1',
      STUB_PREV_IMAGE: '0',
    });
    expect(status).toBe(1);
    expect(stdout).toMatch(/nothing here to go back to/);
    expect(calls.some((call) => / -f docker-compose\.yml -f /.test(call))).toBe(false);
  });

  it('leaves the previous release running when the failed switch never replaced it', () => {
    const { status, calls, stdout } = run('switch', {
      STUB_NEO4J_ACTIVE: '0',
      STUB_SERVING: 'reactome/graphdb_readonly:Release98',
      STUB_MOUNTS: 'websiteangular_graphdb-release98',
      STUB_UP_FAIL: '1',
      STUB_UP_REPLACES: '0',
    });
    expect(status).toBe(1);
    expect(stdout).toMatch(/release 98 already serves/);
    expect(calls.some((call) => / -f docker-compose\.yml -f /.test(call))).toBe(false);
    at(calls, /^docker compose restart content-node$/);
  });

  it('allows another attempt at a release after rolling back to the recorded previous one', () => {
    const { status } = run(
      'switch',
      {
        STUB_NEO4J_ACTIVE: '0',
        STUB_SERVING: 'reactome/graphdb_readonly:Release98',
        STUB_MOUNTS: 'websiteangular_graphdb-release98',
      },
      'host_neo4j=inactive\nprevious_release=98\n'
    );
    expect(status).toBe(0);
  });

  it('never records the release being switched to as the one to go back to', () => {
    const { state } = run('switch', {
      STUB_NEO4J_ACTIVE: '0',
      STUB_SERVING: 'reactome/graphdb_readonly:Release99',
      STUB_GRAPH_RUNNING: 'false',
    });
    expect(state).toBe('host_neo4j=inactive');
  });

  it('takes in a record an earlier version left in the shared place, its well-formed lines only', () => {
    const { status, state, stdout } = run(
      'switch',
      { STUB_NEO4J_ACTIVE: '0' },
      undefined,
      false,
      () =>
        writeFileSync(
          join(scratch, 'old-state'),
          'host_neo4j=active\nrm -rf /\nprevious_release=97\n'
        )
    );
    expect(stdout).toMatch(/moved to/);
    expect(existsSync(join(scratch, 'old-state'))).toBe(false);
    // Taken in, the record says the host database served: with it inactive and an
    // earlier release's image serving, the switch is refused as stale -- the record,
    // not the junk line, is what it read.
    expect(status).toBe(2);
    expect(state).toBe('host_neo4j=active\nprevious_release=97');
  });

  it('leaves alone a record in the shared place that is a link', () => {
    const { stdout, state } = run('switch', {}, undefined, false, () => {
      writeFileSync(join(scratch, 'elsewhere'), 'previous_release=97\n');
      symlinkSync(join(scratch, 'elsewhere'), join(scratch, 'old-state'));
    });
    expect(stdout).not.toMatch(/moved to/);
    expect(state).toBe('host_neo4j=active');
  });

  it('leaves alone a record in the shared place with another link to it', () => {
    const { stdout } = run('switch', {}, undefined, false, () => {
      writeFileSync(join(scratch, 'elsewhere'), 'previous_release=97\n');
      linkSync(join(scratch, 'elsewhere'), join(scratch, 'old-state'));
    });
    expect(stdout).not.toMatch(/moved to/);
  });

  it('keeps an old file that holds no record, rather than taking in nothing', () => {
    const { stdout, state } = run('switch', {}, undefined, false, () =>
      writeFileSync(join(scratch, 'old-state'), 'not a record\n')
    );
    expect(stdout).toMatch(/holds no record; left as it is/);
    expect(existsSync(join(scratch, 'old-state'))).toBe(true);
    expect(state).toBe('host_neo4j=active');
  });

  it('shows the record still in its old place', () => {
    const { status, stdout } = run('check', {}, undefined, false, () =>
      writeFileSync(join(scratch, 'old-state'), 'host_neo4j=active\n')
    );
    expect(status).toBe(0);
    expect(stdout).toMatch(/moved on the next switch, rollback or cleanup\): host_neo4j=active/);
  });

  it('goes back when java-library or Tomcat still answers the previous release', () => {
    for (const env of [{ STUB_JL: '98' }, { STUB_CS: '98' }]) {
      const { status, calls, stdout } = run('switch', env);
      expect(status, stdout).toBe(1);
      at(calls, /^systemctl start neo4j/);
    }
  });

  it('stops and disables the host database, then starts the graph container again, when that does not come back', () => {
    const { calls, stdout } = run('switch', {
      STUB_CN: '98',
      STUB_HOST_START_FAIL: '1',
      STUB_PORT: '0',
    });
    expect(stdout).toMatch(/then starting the\s+graph container again \(release 99,/);
    const start = at(calls, /^systemctl start neo4j/);
    // Stopped, not only disabled, before the container starts: a host database slow
    // to start would otherwise come up beside it (T005).
    const stop = start + at(calls.slice(start), /^systemctl stop neo4j/);
    expect(stop).toBeGreaterThan(start);
    expect(at(calls.slice(start), /^systemctl disable neo4j/)).toBeGreaterThan(0);
    expect(at(calls, /^docker compose start graphdb/)).toBeGreaterThan(stop);
  });

  it('takes no shortcut for a release image on a volume whose name only starts the same', () => {
    const { status, calls } = run('switch', {
      STUB_NEO4J_ACTIVE: '0',
      STUB_SERVING: 'reactome/graphdb_readonly:Release99',
      STUB_MOUNTS: 'websiteangular_graphdb-release99-community',
    });
    expect(status).toBe(0);
    at(calls, /^docker compose up -d graphdb/);
  });

  it('warns of writes Tomcat logs after its restart, not of old lines in its logs', () => {
    const old = run('switch', {}, undefined, false, () =>
      writeFileSync(
        join(scratch, 'tomcat', 'catalina.out'),
        'last week: Server at localhost:7687 no longer accepts writes\n'
      )
    );
    expect(old.status).toBe(0);
    expect(old.stdout).not.toMatch(/WARNING: a web application tried to write/);
    const now = run(
      'switch',
      { STUB_NEW_TOMCAT_LINE: 'Server at localhost:7687 no longer accepts writes' },
      undefined,
      false,
      () => writeFileSync(join(scratch, 'tomcat', 'catalina.out'), 'an older line\n')
    );
    expect(now.stdout).toMatch(/WARNING: a web application tried to write/);
  });

  it('says it could not write the record, and keeps the old one, when the new place is taken', () => {
    const { status, stderr } = run('switch', {}, undefined, false, () => {
      writeFileSync(join(scratch, 'old-state'), 'host_neo4j=active\n');
      mkdirSync(join(scratch, 'state.new'));
    });
    expect(status).toBe(2);
    expect(stderr).toMatch(/could not write .*; the record stays in/);
    expect(existsSync(join(scratch, 'old-state'))).toBe(true);
  });

  it('refuses a state directory someone else owns', () => {
    const { status, stderr, calls } = run('switch', { NEXT_RELEASE_STATE: '/usr/state' });
    expect(status).toBe(2);
    expect(stderr).toMatch(/\/usr is not yours alone/);
    expect(calls).toEqual([]);
  });

  it('refuses a state directory others can write to, and changes nothing', () => {
    const shared = join(scratch, 'shared');
    mkdirSync(shared, { recursive: true });
    chmodSync(shared, 0o777);
    const { status, stderr, calls } = run('switch', { NEXT_RELEASE_STATE: join(shared, 'state') });
    expect(status).toBe(2);
    expect(stderr).toMatch(/is not yours alone/);
    expect(calls).toEqual([]);
    expect(statSync(shared).mode & 0o777).toBe(0o777);
  });

  it('stops, rather than removing the volume, when it cannot look inside it', () => {
    const { status, calls, stderr } = run('switch', { STUB_VOLUME: '1', STUB_MARKER_ERROR: '1' });
    expect(status).toBe(2);
    expect(stderr).toMatch(/could not look inside websiteangular_graphdb-release99/);
    expect(calls.some((call) => /^docker volume rm/.test(call))).toBe(false);
  });

  it('gives up at once when the previous release stops again while starting', () => {
    const { status, stdout, raw } = run('switch', {
      STUB_NEO4J_ACTIVE: '0',
      STUB_SERVING: 'reactome/graphdb_readonly:Release98',
      STUB_MOUNTS: 'websiteangular_graphdb-release98',
      STUB_UP_FAIL: '1',
      STUB_PREV_DIES: '1',
      GRAPH_WAIT: '1000',
    });
    expect(status).toBe(1);
    expect(stdout).toMatch(/release 98 did not start again/);
    expect(raw.split('\n').filter((line) => /^docker logs --since/.test(line)).length).toBeLessThan(
      5
    );
  });

  it('says so when it cannot write the override for the previous release', () => {
    // Its own state directory, where a directory stands in the override's place.
    const own = join(scratch, 'unwritable');
    rmSync(own, { recursive: true, force: true });
    mkdirSync(join(own, 'state.release98.yml'), { recursive: true, mode: 0o700 });
    chmodSync(own, 0o700);
    const { status, stdout } = run('switch', {
      NEXT_RELEASE_STATE: join(own, 'state'),
      STUB_NEO4J_ACTIVE: '0',
      STUB_SERVING: 'reactome/graphdb_readonly:Release98',
      STUB_MOUNTS: 'websiteangular_graphdb-release98',
      STUB_UP_FAIL: '1',
    });
    expect(status).toBe(1);
    expect(stdout).toMatch(/could not write .*state\.release98\.yml/);
  });

  it('refuses a new release while the record of what served is from an earlier switch', () => {
    const { status, stderr, calls } = run(
      'switch',
      { STUB_NEO4J_ACTIVE: '0', STUB_SERVING: 'reactome/graphdb_readonly:Release98' },
      'host_neo4j=inactive\nprevious_release=97\n'
    );
    expect(status).toBe(2);
    expect(stderr).toMatch(/run cleanup first/);
    expect(calls).toEqual([]);
  });

  it('goes back when interrupted while the host database stops', () => {
    const { status, calls } = run('switch', { STUB_INT_ON_STOP: '1' });
    expect(status).toBe(130);
    expect(at(calls, /^systemctl start neo4j/)).toBeGreaterThan(at(calls, /^systemctl stop neo4j/));
  });

  it('leaves the graph serving when interrupted after it started', () => {
    const { status, calls, stdout } = run('switch', { STUB_INT_ON_TOMCAT: '1' });
    expect(status).toBe(130);
    expect(stdout).toMatch(/interrupted: the graph serves release 99; run switch again/);
    expect(calls.some((call) => /^systemctl start neo4j/.test(call))).toBe(false);
  });

  it('removes and fills again a volume an earlier run did not finish filling', () => {
    const { status, calls } = run('switch', { STUB_VOLUME: '1', STUB_FILLED: '0' });
    expect(status).toBe(0);
    const removed = at(calls, /^docker volume rm websiteangular_graphdb-release99/);
    const refilled = at(calls, /^docker volume create .*websiteangular_graphdb-release99/);
    expect(refilled).toBeGreaterThan(removed);
    expect(at(calls, /^docker compose up -d graphdb/)).toBeGreaterThan(refilled);
  });

  it('marks, and keeps, an unmarked volume a container has already used', () => {
    const { status, calls } = run('switch', {
      STUB_VOLUME: '1',
      STUB_FILLED: '0',
      STUB_VOLUME_USERS: 'abc123',
    });
    expect(status).toBe(0);
    expect(calls.some((call) => /^docker volume rm/.test(call))).toBe(false);
    at(calls, /^docker run .*websiteangular_graphdb-release99.* -c touch/);
  });

  it('goes back once, even when the rollback itself cannot reach the graph container', () => {
    const { status, calls } = run('switch', { STUB_UP_FAIL: '1', STUB_GRAPH_STOP_FAIL: '1' });
    expect(status).toBe(1);
    expect(calls.filter((call) => /^systemctl start neo4j/.test(call))).toHaveLength(1);
    expect(calls.filter((call) => /stop graphdb/.test(call))).toHaveLength(1);
  });

  it('goes back when the host database does not stop cleanly', () => {
    const { status, calls } = run('switch', { STUB_STOP_FAIL: '1' });
    expect(status).toBe(1);
    at(calls, /^systemctl start neo4j/);
    expect(calls.some((call) => /up -d graphdb/.test(call))).toBe(false);
  });

  it('removes a volume it could not fill, so a second run fills it again', () => {
    const { status, calls, stderr } = run('switch', { STUB_FILL_FAIL: '1' });
    expect(status).toBe(2);
    expect(stderr).toMatch(/could not fill websiteangular_graphdb-release99; it is removed/);
    at(calls, /^docker volume rm websiteangular_graphdb-release99/);
    expect(calls.some((call) => /^systemctl stop neo4j/.test(call))).toBe(false);
  });

  it('on a second run, restarts and checks the services without touching the graph', () => {
    const { status, calls, stdout } = run(
      'switch',
      { STUB_NEO4J_ACTIVE: '0', STUB_SERVING: 'reactome/graphdb_readonly:Release99' },
      'host_neo4j=active\n'
    );
    expect(status, stdout).toBe(0);
    expect(stdout).toMatch(/the graph already serves release 99/);
    at(calls, /^docker compose restart content-node/);
    at(calls, /^systemctl restart tomcat9/);
    expect(calls.some((call) => /graphdb|neo4j/.test(call))).toBe(false);
  });

  it('goes back when Tomcat or content-node cannot be restarted', () => {
    for (const env of [{ STUB_TOMCAT_FAIL: '1' }, { STUB_CN_RESTART_FAIL: '1' }]) {
      const { status, calls } = run('switch', env);
      expect(status).toBe(1);
      at(calls, /^systemctl start neo4j/);
    }
  });

  // content-node's release is its version answer, never its health report, which holds
  // more (its `live` once had a "release" of its own) and says one whatever the graph does.
  it("waits for content-node's version answer, never its health report", () => {
    for (const env of [
      { STUB_CN: '98', STUB_CN_HEALTH: '99', STUB_CN_LIVE: '99' },
      { STUB_CN: 'null', STUB_CN_HEALTH: '99' },
    ]) {
      const { calls, stdout } = run('switch', env);
      expect(
        calls.some((call) => /^systemctl start neo4j/.test(call)),
        stdout
      ).toBe(true);
    }
  });

  // java-library has no plain answer: its health report's top-level release alone, never
  // one in an object within it, whatever keys come before and after it there.
  it("reads java-library's top-level release, never a nested one", () => {
    const nested = run('switch', { STUB_JL: '98', STUB_JL_NESTED: '99' });
    expect(nested.status, nested.stdout).toBe(1);
    at(nested.calls, /^systemctl start neo4j/);
    const top = run('switch', { STUB_JL: '99', STUB_JL_NESTED: '98' });
    expect(top.status, top.stdout).toBe(0);
  });

  it('restarts the services on the host database it went back to, once that listens', () => {
    const { calls, stdout } = run('switch', { STUB_CN: '98' });
    const start = at(calls, /^systemctl start neo4j/);
    expect(at(calls.slice(start), /^docker compose restart content-node$/)).toBeGreaterThan(0);
    // Figures made from the release being left are dropped too.
    expect(
      at(calls.slice(start), /^docker run .*websiteangular_render-cache:\/cache/)
    ).toBeGreaterThan(0);
    expect(stdout).toMatch(/host database listening on 7687/);
    const deaf = run('switch', { STUB_CN: '98', STUB_PORT: '0' });
    expect(deaf.stdout).toMatch(/nothing listening on 7687/);
  });

  it('says when a web application tried to write to the read-only graph', () => {
    const { status, stdout } = run('switch', { STUB_WRITES: '1' });
    expect(status).toBe(0);
    expect(stdout).toMatch(/WARNING: a web application tried to write/);
  });

  it('refuses a new release while the host database record is from an earlier switch', () => {
    const stale = run(
      'switch',
      { STUB_NEO4J_ACTIVE: '0', STUB_SERVING: 'reactome/graphdb_readonly:Release98' },
      'host_neo4j=active\n'
    );
    expect(stale.status).toBe(2);
    expect(stale.stderr).toMatch(/run cleanup first/);
    expect(stale.calls).toEqual([]);
  });

  it('goes back when a cache cannot be cleared', () => {
    const { status, stdout, calls } = run('switch', { STUB_RUN_FAIL: '1' });
    expect(status).toBe(1);
    expect(stdout).toMatch(/could not clear websiteangular_java-library-cache/);
    at(calls, /^systemctl start neo4j/);
  });

  it('goes back when render does not come back healthy', () => {
    const { status, stdout } = run('switch', { STUB_HEALTH: 'unhealthy' });
    expect(status).toBe(1);
    expect(stdout).toMatch(/render is unhealthy, not healthy/);
  });

  it("keeps the first switch's record on a second switch, so rollback still reaches the host", () => {
    const { status, state } = run(
      'switch',
      { STUB_NEO4J_ACTIVE: '0', STUB_SERVING: 'reactome/graphdb_readonly:Release99' },
      'host_neo4j=active\n'
    );
    expect(status).toBe(0);
    expect(state).toBe('host_neo4j=active');
  });

  it('leaves the graph running when there is no host database to go back to', () => {
    for (const before of ['host_neo4j=inactive\n', undefined]) {
      const { status, calls, stdout } = run('rollback', {}, before);
      expect(status).toBe(1);
      expect(stdout).toMatch(/nothing here to go back to/);
      expect(calls).toEqual([]);
    }
  });

  it('goes back when content-node still answers the previous release', () => {
    const { status, calls, stdout } = run('switch', { STUB_CN: '98' });
    expect(status).toBe(1);
    expect(stdout).toMatch(/content_node answers 98, not 99/);
    at(calls, /^systemctl start neo4j/);
  });

  it('says how to go back when the host database was not what served', () => {
    const { status, stdout } = run('switch', { STUB_NEO4J_ACTIVE: '0', STUB_CN: '98' });
    expect(status).toBe(1);
    expect(stdout).toMatch(/check out its docker-compose\.yml and run switch again/);
  });

  it('changes nothing without root', () => {
    const { status, calls, stderr } = run('switch', { STUB_UID: '1000' });
    expect(status).toBe(2);
    expect(stderr).toMatch(/run with sudo/);
    expect(calls).toEqual([]);
  });

  it('refuses before any change when the new volume would not fit', () => {
    const { status, calls, stderr } = run('switch', { STUB_FREE_KB: '1000000' });
    expect(status).toBe(2);
    expect(stderr).toMatch(/under 5 GB free/);
    expect(calls).toEqual([]);
  });

  it('removes the previous releases only while the new one is served', () => {
    const refused = run('cleanup', { STUB_CN: '98' });
    expect(refused.status).toBe(2);
    expect(refused.calls).toEqual([]);
    const { status, calls } = run('cleanup');
    expect(status).toBe(0);
    expect(calls).toContain('docker volume rm websiteangular_graphdb-release98-community');
    expect(calls).toContain('docker rmi local-test/graphdb:Release98-community');
    expect(calls.some((call) => /release99|Release99/.test(call) && /rm/.test(call))).toBe(false);
  });
});

/**
 * /download/current/ (spec 032 T038): the switch moves the release nginx's
 * site-local download-release.map names to the one now serving, and reloads nginx.
 */
describe('the release /download/current/ means', () => {
  const comment = '# the release /download/current/ means here\n';
  let folders = 0;
  /** A fresh site-local folder, holding `map` as download-release.map when given. */
  function siteLocal(map?: string, mode = 0o640): { folder: string; file: string } {
    const folder = join(scratch, `site-local-${++folders}`);
    mkdirSync(folder);
    const file = join(folder, 'download-release.map');
    if (map !== undefined) {
      writeFileSync(file, map);
      chmodSync(file, mode);
    }
    return { folder, file };
  }
  const nginxCalls = (calls: string[]) => calls.filter((call) => / exec -T nginx /.test(call));

  it('names the new release, keeping the host, the comments and the mode, then tests and reloads nginx', () => {
    const { folder, file } = siteLocal(`${comment}beta.reactome.org 98;\n`);
    const before = statSync(file);
    const { status, stdout, calls } = run('switch', { NGINX_SITE_LOCAL: folder });
    expect(status, stdout).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe(`${comment}beta.reactome.org 99;\n`);
    const after = statSync(file);
    // Replaced whole by a rename (a new file), never written in place, and nothing
    // of its own left beside it.
    expect(after.ino).not.toBe(before.ino);
    expect(after.mode & 0o777).toBe(0o640);
    expect(readdirSync(folder)).toEqual(['download-release.map']);
    const test = at(calls, /^docker compose exec -T nginx nginx -t$/);
    expect(at(calls, /^docker compose exec -T nginx nginx -s reload$/)).toBeGreaterThan(test);
    expect(test).toBeGreaterThan(at(calls, /^systemctl restart tomcat9/));
    expect(stdout).toMatch(/nginx reloaded: \/download\/current\/ is release 99/);
    expect(stdout).toMatch(
      /\/download\/current\/: release 99 \(beta\.reactome\.org\), as docker-compose\.yml names/
    );
  });

  it("reads the folder from compose's .env when the environment does not name it", () => {
    const { folder, file } = siteLocal('reactome.org 98;\n');
    const env = join(scratch, 'compose.env');
    writeFileSync(
      env,
      `NGINX_SITE_LOCAL=/elsewhere\nNGINX_SITE_LOCAL="${folder}" # the server's\n`
    );
    const { status } = run('switch', { NEXT_RELEASE_COMPOSE_ENV: env });
    expect(status).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe('reactome.org 99;\n');
  });

  it('writes the line but reloads nothing when nginx is not running', () => {
    const { folder, file } = siteLocal('beta.reactome.org 98;\n');
    const { status, stdout, calls } = run('switch', {
      NGINX_SITE_LOCAL: folder,
      STUB_NGINX_RUNNING: 'false',
    });
    expect(status).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe('beta.reactome.org 99;\n');
    expect(nginxCalls(calls)).toEqual([]);
    expect(stdout).toMatch(/nginx is not running/);
  });

  it('puts the old file back, reloads nothing and says so, without failing the switch, when nginx -t fails', () => {
    const { folder, file } = siteLocal('beta.reactome.org 98;\n', 0o604);
    const { status, stdout, calls } = run('switch', {
      NGINX_SITE_LOCAL: folder,
      STUB_NGINX_T_FAIL: '1',
    });
    expect(status).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe('beta.reactome.org 98;\n');
    expect(statSync(file).mode & 0o777).toBe(0o604);
    expect(readdirSync(folder)).toEqual(['download-release.map']);
    expect(calls.some((call) => /nginx -s reload/.test(call))).toBe(false);
    expect(stdout).toMatch(
      /WARNING: nginx -t failed with the new line, so .* is back to release 98/
    );
    expect(stdout).toMatch(/stand-in failure/);
    // Said again after the steps printed at the end.
    expect(stdout.trimEnd()).toMatch(/WARNING, \/download\/current\/: nginx -t failed[^\n]*$/);
  });

  it('creates nothing, and says it is not managed here, without a folder or a map', () => {
    const unset = run('switch');
    expect(unset.status).toBe(0);
    expect(unset.stdout).toMatch(/not managed here: NGINX_SITE_LOCAL is not set/);
    expect(nginxCalls(unset.calls)).toEqual([]);
    const { folder } = siteLocal();
    const missing = run('switch', { NGINX_SITE_LOCAL: folder });
    expect(missing.status).toBe(0);
    expect(missing.stdout).toMatch(
      /not managed here: .* holds no download-release\.map \(nothing created\)/
    );
    expect(readdirSync(folder)).toEqual([]);
    expect(nginxCalls(missing.calls)).toEqual([]);
  });

  it('leaves a malformed map as it is, and says what is wrong with it', () => {
    const cases: [string, RegExp][] = [
      [`${comment}`, /holds 0 lines naming a release, not one/],
      ['beta.reactome.org 98;\nreactome.org 98;\n', /holds 2 lines naming a release, not one/],
      ['beta.reactome.org current;\n', /its line is not `<host> <release>;`/],
      ['beta.reactome.org 98\n', /its line is not `<host> <release>;`/],
    ];
    for (const [map, problem] of cases) {
      const { folder, file } = siteLocal(map);
      const before = statSync(file);
      const { status, stdout, calls } = run('switch', { NGINX_SITE_LOCAL: folder });
      expect(status, map).toBe(0);
      expect(readFileSync(file, 'utf8'), map).toBe(map);
      expect(statSync(file).ino).toBe(before.ino);
      expect(stdout, map).toMatch(new RegExp(`WARNING: .*left as it is: it ${problem.source}`));
      expect(nginxCalls(calls), map).toEqual([]);
    }
  });

  it('leaves a map that is a link alone', () => {
    const { folder, file } = siteLocal();
    const target = join(scratch, 'linked.map');
    writeFileSync(target, 'beta.reactome.org 98;\n');
    symlinkSync(target, file);
    const { stdout } = run('switch', { NGINX_SITE_LOCAL: folder });
    expect(readFileSync(target, 'utf8')).toBe('beta.reactome.org 98;\n');
    expect(stdout).toMatch(/left as it is: it is not a plain file/);
  });

  it('names the previous release again on rollback', () => {
    const { folder, file } = siteLocal('reactome.org 99;\n');
    const { status, stdout, calls } = run(
      'rollback',
      {
        NGINX_SITE_LOCAL: folder,
        STUB_NEO4J_ACTIVE: '0',
        STUB_SERVING: 'reactome/graphdb_readonly:Release99',
      },
      'host_neo4j=inactive\nprevious_release=98\n'
    );
    expect(status, stdout).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe('reactome.org 98;\n');
    at(calls, /^docker compose exec -T nginx nginx -s reload$/);
  });

  it('on rollback to the host database, names the release content-node answers', () => {
    const { folder, file } = siteLocal('beta.reactome.org 99;\n');
    const { status } = run(
      'rollback',
      { NGINX_SITE_LOCAL: folder, STUB_CN: '98' },
      'host_neo4j=active\n'
    );
    expect(status).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe('beta.reactome.org 98;\n');
  });

  it('check says whether the map names the release docker-compose.yml does', () => {
    const same = siteLocal('beta.reactome.org 99;\n');
    const matched = run('check', { NGINX_SITE_LOCAL: same.folder });
    expect(matched.status).toBe(0);
    expect(matched.stdout).toMatch(
      /\/download\/current\/: release 99 \(beta\.reactome\.org\), as docker-compose\.yml names/
    );
    const behind = siteLocal('beta.reactome.org 98;\n');
    const mismatched = run('check', { NGINX_SITE_LOCAL: behind.folder });
    expect(mismatched.stdout).toMatch(
      /\/download\/current\/: release 98 \(beta\.reactome\.org\), NOT docker-compose\.yml's 99/
    );
    expect(readFileSync(behind.file, 'utf8')).toBe('beta.reactome.org 98;\n');
    expect(mismatched.calls).toEqual([]);
  });
});

/**
 * What differs between servers, as settings with today's values as defaults
 * (specs/035 T004, research R5): the compose project, the two health ports,
 * Tomcat's and the host graph's units, and the credentials file, given by a
 * deploy script that runs this as another account.
 */
describe('the switch on another server', () => {
  /** A compose .env for the switch to read, in place of the checkout's. */
  function composeEnv(text: string): string {
    const file = join(scratch, 'compose.env');
    writeFileSync(file, text);
    return file;
  }

  it("names today's project, ports and units when nothing is set", () => {
    const { status, raw } = run('switch');
    expect(status).toBe(0);
    expect(raw).toMatch(/^docker inspect .* websiteangular-graphdb-1$/m);
    expect(raw).toMatch(/^compose project=websiteangular credentials=/m);
    expect(raw).toMatch(
      /^curl .*http:\/\/127\.0\.0\.1:4400\/ContentService\/data\/database\/version$/m
    );
    expect(raw).toMatch(/^curl .*http:\/\/127\.0\.0\.1:4360\/health$/m);
    expect(raw).toMatch(/^systemctl stop neo4j$/m);
    expect(raw).toMatch(/^systemctl restart tomcat9$/m);
  });

  it("switches another compose project's containers and volumes, never today's", () => {
    const { status, raw, calls } = run('switch', { COMPOSE_PROJECT: 'candidate' });
    expect(status, raw).toBe(0);
    expect(raw).not.toMatch(/websiteangular/);
    expect(raw).toMatch(/^docker inspect .* candidate-graphdb-1$/m);
    at(
      calls,
      /^docker volume create --label com\.docker\.compose\.project=candidate .* candidate_graphdb-release99$/
    );
    at(calls, /^docker run .*candidate_java-library-cache:\/cache/);
    at(calls, /^docker run .*candidate_render-cache:\/cache/);
    // compose is told the same project, so what it starts is what is inspected.
    const projects = new Set(
      [...raw.matchAll(/^compose project=(\S*) /gm)].map(([, project]) => project)
    );
    expect([...projects]).toEqual(['candidate']);
  });

  it("names the project after the checkout's folder, as compose does, when nothing is set", () => {
    const { status, raw } = run('switch', { CHECKOUT: 'Candidate.Site' });
    expect(status, raw).toBe(0);
    expect(raw).toMatch(/^docker inspect .* candidatesite-graphdb-1$/m);
    expect(raw).toMatch(/^compose project=candidatesite /m);
    expect(raw).not.toMatch(/websiteangular/);
  });

  it("drops a folder's leading - or _, as compose does", () => {
    expect(run('check', { CHECKOUT: '_Lead' }).raw).toMatch(/^docker inspect .* lead-graphdb-1$/m);
  });

  it("looks in the Tomcat unit's own log folder unless told another", () => {
    const { stdout } = run('switch', {
      TOMCAT_UNIT: 'tomcat10',
      TOMCAT_LOGS: '',
      STUB_WRITES: '1',
    });
    expect(stdout).toMatch(/\(journalctl -u tomcat10, \/var\/log\/tomcat10\)/);
  });

  it('takes COMPOSE_PROJECT over compose’s own setting, and that over the folder', () => {
    const env = { NEXT_RELEASE_COMPOSE_ENV: composeEnv('COMPOSE_PROJECT_NAME=from-env-file\n') };
    expect(run('check', { ...env, COMPOSE_PROJECT: 'given' }).raw).toMatch(
      /^docker inspect .* given-graphdb-1$/m
    );
    expect(run('check', { ...env, COMPOSE_PROJECT_NAME: 'from-environment' }).raw).toMatch(
      /^docker inspect .* from-environment-graphdb-1$/m
    );
    expect(run('check', env).raw).toMatch(/^docker inspect .* from-env-file-graphdb-1$/m);
  });

  it("removes only its own project's previous graphs", () => {
    const { status, calls, raw } = run('cleanup', { COMPOSE_PROJECT: 'candidate' });
    expect(status, raw).toBe(0);
    expect(raw).toMatch(/^docker inspect .* candidate-graphdb-1$/m);
    expect(calls.filter((call) => /^docker volume rm /.test(call))).toEqual([
      'docker volume rm candidate_graphdb-release98',
    ]);
  });

  it("goes back to its own project's previous release", () => {
    const { status, calls, raw } = run(
      'switch',
      {
        COMPOSE_PROJECT: 'candidate',
        STUB_NEO4J_ACTIVE: '0',
        STUB_SERVING: 'reactome/graphdb_readonly:Release98',
        STUB_MOUNTS: 'candidate_graphdb-release98',
        STUB_UP_FAIL: '1',
      },
      undefined
    );
    expect(status).toBe(1);
    expect(raw).toMatch(/^docker volume inspect candidate_graphdb-release98$/m);
    at(
      calls,
      /^docker compose -f docker-compose\.yml -f .*\.release98\.yml up -d --no-build graphdb/
    );
    expect(raw).not.toMatch(/websiteangular/);
  });

  it("takes the project from compose's own setting in .env, as compose does", () => {
    const { status, raw } = run('switch', {
      NEXT_RELEASE_COMPOSE_ENV: composeEnv('COMPOSE_PROJECT_NAME=candidate # dev\n'),
    });
    expect(status, raw).toBe(0);
    expect(raw).toMatch(/^docker inspect .* candidate-graphdb-1$/m);
    expect(raw).not.toMatch(/websiteangular/);
  });

  it('refuses a project name compose would not take, before changing anything', () => {
    const { status, stderr, calls } = run('switch', { COMPOSE_PROJECT: 'Bad name' });
    expect(status).toBe(2);
    expect(stderr).toMatch(/the compose project is not a compose project name: Bad name/);
    expect(calls).toEqual([]);
  });

  it('asks content-node and java-library on the ports the project gives them', () => {
    const ports = { STUB_CN_PORT: '4401', STUB_JL_PORT: '4361' };
    const given = run('switch', { ...ports, CONTENT_NODE_PORT: '4401', JAVA_LIBRARY_PORT: '4361' });
    expect(given.status, given.stdout).toBe(0);
    expect(given.raw).toMatch(
      /^curl .*http:\/\/127\.0\.0\.1:4401\/ContentService\/data\/database\/version$/m
    );
    expect(given.raw).toMatch(/^curl .*http:\/\/127\.0\.0\.1:4361\/health$/m);
    expect(given.raw).not.toMatch(/:(4400|4360)\//);

    const fromEnv = run('switch', {
      ...ports,
      NEXT_RELEASE_COMPOSE_ENV: composeEnv('CONTENT_NODE_PORT=4401\nJAVA_LIBRARY_PORT="4361"\n'),
    });
    expect(fromEnv.status, fromEnv.stdout).toBe(0);
    expect(fromEnv.raw).not.toMatch(/:(4400|4360)\//);
  });

  it('restarts and stops the units it is told', () => {
    const { status, raw } = run('switch', {
      TOMCAT_UNIT: 'tomcat10',
      HOST_GRAPH_UNIT: 'graph-old',
    });
    expect(status, raw).toBe(0);
    expect(raw).toMatch(/^systemctl is-active --quiet graph-old$/m);
    expect(raw).toMatch(/^systemctl stop graph-old$/m);
    expect(raw).toMatch(/^systemctl disable graph-old$/m);
    expect(raw).toMatch(/^systemctl restart tomcat10$/m);
    expect(raw).toMatch(/^journalctl -u tomcat10 /m);
    expect(raw).not.toMatch(/tomcat9|neo4j$/m);
  });

  it('disables the host graph under the unit it is told when it does not come back', () => {
    const { raw } = run(
      'rollback',
      { HOST_GRAPH_UNIT: 'graph-old', STUB_PORT: '0' },
      'host_neo4j=active\n'
    );
    expect(raw).toMatch(/^systemctl disable graph-old$/m);
    expect(raw).not.toMatch(/ neo4j$/m);
  });

  it('goes back to the host graph under the unit it is told', () => {
    const { status, raw } = run(
      'rollback',
      { TOMCAT_UNIT: 'tomcat10', HOST_GRAPH_UNIT: 'graph-old' },
      'host_neo4j=active\n'
    );
    expect(status).toBe(0);
    expect(raw).toMatch(/^systemctl start graph-old$/m);
    expect(raw).toMatch(/^systemctl restart tomcat10$/m);
    expect(raw).not.toMatch(/tomcat9|neo4j$/m);
  });

  it('uses the credentials file it is given, else the one in the home of who ran sudo', () => {
    const given = run('switch');
    expect(given.status).toBe(0);
    expect(given.raw).toContain(`credentials=${credentials}`);

    // Unset: the sudo user's home (getent's stand-in says it is the scratch folder),
    // which holds none here, so the switch stops before changing anything.
    const found = run('switch', { CONTENT_NODE_ENV_FILE: '' });
    expect(found.status).toBe(2);
    expect(found.stderr).toContain(`no credentials file at ${join(scratch, '.content-node.env')}`);
    expect(found.calls).toEqual([]);
  });
});

/**
 * Filling ahead, and a switch or rollback before the stack's services run
 * (specs/035 T005, research R5 and R7): on a server's first move the services
 * are not started yet, and nothing here may start them, nor run two graphs.
 */
describe('the switch before the stack runs', () => {
  const STACK_STOPPED = {
    STUB_STOPPED: 'content-node java-library render',
    STUB_TOMCAT_ACTIVE: '0',
  };

  it('fills the release on its own, starting no graph and stopping nothing', () => {
    const { status, calls, stdout } = run('fill');
    expect(status, stdout).toBe(0);
    const order = [
      /^docker compose build --pull graphdb/,
      /^docker volume create .*websiteangular_graphdb-release99/,
      /^docker run --rm --entrypoint sh -v websiteangular_graphdb-release99:\/var\/lib\/neo4j\/data .* -c touch/,
    ].map((pattern) => at(calls, pattern));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(
      calls.filter((call) => /^systemctl |compose (up|start|restart|stop) /.test(call))
    ).toEqual([]);
    expect(stdout).toMatch(/release 99 is ready to switch to; nothing serves it yet/);
  });

  it('builds again but does not fill again once fill has run', () => {
    const { status, calls, stdout } = run('switch', { STUB_VOLUME: '1', STUB_FILLED: '1' });
    expect(status, stdout).toBe(0);
    // Built again: the read-only image's files may have changed since fill.
    expect(at(calls, /^docker compose build --pull graphdb/)).toBeLessThan(
      at(calls, /^docker compose up -d graphdb/)
    );
    expect(calls.some((call) => /volume create|-c touch/.test(call))).toBe(false);
  });

  it('fills first when a switch finds it has not been run', () => {
    const { status, calls } = run('switch', { STUB_VOLUME: '1', STUB_FILLED: '0' });
    expect(status).toBe(0);
    expect(at(calls, /^docker compose build --pull graphdb/)).toBeLessThan(
      at(calls, /^docker compose up -d graphdb/)
    );
  });

  it('neither fails on nor starts services that are not running, clearing their caches', () => {
    const { status, calls, stdout } = run('switch', STACK_STOPPED);
    expect(status, stdout).toBe(0);
    at(calls, /^systemctl stop neo4j/);
    at(calls, /^docker compose up -d graphdb/);
    expect(
      calls.filter((call) =>
        /compose (restart|up -d (content-node|java-library|render))|restart tomcat9/.test(call)
      )
    ).toEqual([]);
    at(calls, /^docker run .*websiteangular_java-library-cache:\/cache/);
    at(calls, /^docker run .*websiteangular_render-cache:\/cache/);
    expect(stdout).toMatch(/content-node did not run when the switch began: left as it is/);
    expect(stdout).toMatch(/Tomcat \(tomcat9\) did not run when the switch began/);
  });

  it('restarts only what runs: Tomcat on the old site, not the stack', () => {
    const { status, calls } = run('switch', { STUB_STOPPED: STACK_STOPPED.STUB_STOPPED });
    expect(status).toBe(0);
    at(calls, /^systemctl restart tomcat9/);
    expect(calls.some((call) => /compose restart/.test(call))).toBe(false);
  });

  it('starts again, on rollback, a service the switch itself stopped', () => {
    // The cache could not be cleared after java-library was stopped for it.
    const { status, calls } = run('switch', { STUB_RUN_FAIL: '1' });
    expect(status).toBe(1);
    const stop = at(calls, /^docker compose stop java-library$/);
    expect(at(calls.slice(stop), /^docker compose restart java-library$/)).toBeGreaterThan(0);
  });

  it('on a second run after an interruption, starts what ran when the first began', () => {
    const { status, calls } = run(
      'switch',
      {
        STUB_NEO4J_ACTIVE: '0',
        STUB_SERVING: 'reactome/graphdb_readonly:Release99',
        STUB_STOPPED: 'java-library render',
      },
      'host_neo4j=active\n',
      false,
      () =>
        writeFileSync(
          join(scratch, 'state.running'),
          'release=99\ncontent-node\njava-library\nrender\ntomcat\n'
        )
    );
    expect(status).toBe(0);
    at(calls, /^docker compose up -d java-library$/);
    at(calls, /^docker compose up -d render$/);
    // Done: the record of what ran goes.
    expect(existsSync(join(scratch, 'state.running'))).toBe(false);
  });

  it("clears a cache whose service has no container, with the release's graph image", () => {
    const { status, calls } = run('switch', {
      STUB_ABSENT: 'render',
    });
    expect(status).toBe(0);
    at(
      calls,
      /^docker run .*websiteangular_render-cache:\/cache reactome\/graphdb_readonly:Release99/
    );
    expect(calls.some((call) => /up -d render/.test(call))).toBe(false);
  });

  it('keeps no record of what ran once a switch or a rollback ends, nor after a refused one', () => {
    const switched = run('switch');
    expect(switched.status).toBe(0);
    expect(existsSync(join(scratch, 'state.running'))).toBe(false);
    const failed = run('switch', { STUB_UP_FAIL: '1' });
    expect(failed.status).toBe(1);
    expect(existsSync(join(scratch, 'state.running'))).toBe(false);
    // Refused before anything serving was touched: no record written.
    const refused = run('switch', { STUB_MARKER_ERROR: '1', STUB_VOLUME: '1' });
    expect(refused.status).toBe(2);
    expect(existsSync(join(scratch, 'state.running'))).toBe(false);
  });

  it('clears caches without ever pulling, and keeps no record when there is nothing to go back to', () => {
    const switched = run('switch');
    at(switched.calls, /^docker run --rm --pull never .*:\/cache /);
    const nothing = run(
      'rollback',
      { STUB_NEO4J_ACTIVE: '0', STUB_PREV_IMAGE: '0' },
      'host_neo4j=inactive\nprevious_release=98\n',
      false,
      () => writeFileSync(join(scratch, 'state.running'), 'release=99\ncontent-node\n')
    );
    expect(nothing.status).toBe(1);
    expect(existsSync(join(scratch, 'state.running'))).toBe(false);
  });

  it('check names a record a switch left', () => {
    const { stdout } = run('check', {}, undefined, false, () =>
      writeFileSync(join(scratch, 'state.running'), 'release=99\nrender\n')
    );
    expect(stdout).toMatch(
      /a switch left a record of what ran when it began \(release=99 render \)/
    );
  });

  it("ignores another release's record of what ran", () => {
    const { status, calls } = run(
      'rollback',
      { STUB_STOPPED: 'java-library' },
      'host_neo4j=active\n',
      false,
      () => writeFileSync(join(scratch, 'state.running'), 'release=98\njava-library\n')
    );
    expect(status).toBe(0);
    expect(calls.some((call) => /java-library/.test(call) && /restart|up -d/.test(call))).toBe(
      false
    );
  });

  it('rolls back without starting a stopped content-node', () => {
    const { status, calls } = run(
      'rollback',
      { STUB_STOPPED: 'content-node' },
      'host_neo4j=active\n'
    );
    expect(status).toBe(0);
    expect(calls.some((call) => /restart .*content-node/.test(call))).toBe(false);
    at(calls, /^docker compose restart java-library$/);
    at(calls, /^systemctl restart tomcat9/);
  });

  it('never starts the container while the host database could not be stopped', () => {
    const { status, calls, stdout } = run(
      'rollback',
      { STUB_PORT: '0', STUB_STOP_FAIL: '1' },
      'host_neo4j=active\n'
    );
    // Nothing serves the graph's port: the rollback failed, whatever else it did.
    expect(status).toBe(1);
    at(calls, /^systemctl stop neo4j/);
    expect(calls.some((call) => /compose (start|up -d) graphdb/.test(call))).toBe(false);
    expect(stdout).toMatch(/the graph container is not started\s+\(never two graphs\)/);
  });
});

/**
 * dev beside beta (specs/035 T016, research R6): dev's first release takes the graph
 * from beta's project, whose container holds the graph's port. PREVIOUS_GRAPH_PROJECT
 * names it; its graph is stopped before dev's starts, started again by a rollback, and
 * removed by cleanup. And each project keeps its own record.
 */
describe('the graph taken from another project', () => {
  const handover = {
    COMPOSE_PROJECT: 'candidate',
    PREVIOUS_GRAPH_PROJECT: 'websiteangular',
    STUB_OTHER: 'websiteangular',
    STUB_NEO4J_ACTIVE: '0',
    STUB_ABSENT: 'graphdb',
  };

  it("stops the other project's graph before this one's starts, and records it", () => {
    const { status, calls, state, raw } = run('switch', handover);
    expect(status, raw).toBe(0);
    const stop = at(calls, /^docker stop --time 120 websiteangular-graphdb-1$/);
    expect(at(calls, /^docker compose up -d graphdb$/)).toBeGreaterThan(stop);
    expect(state).toBe('host_neo4j=inactive\nprevious_project=websiteangular\nprevious_release=98');
    // Nothing else of the other project's is touched.
    expect(
      calls.filter((call) => /websiteangular/.test(call) && !/^docker stop /.test(call))
    ).toEqual([]);
  });

  it("leaves the other project's graph alone when it is not running", () => {
    const { status, calls } = run('switch', { ...handover, STUB_OTHER_RUNNING: '0' });
    expect(status).toBe(0);
    expect(calls.some((call) => /websiteangular-graphdb-1/.test(call))).toBe(false);
  });

  it("starts the other project's graph again when this one does not start", () => {
    const { status, calls, stdout } = run('switch', {
      ...handover,
      STUB_UP_FAIL: '1',
      STUB_UP_REPLACES: '0',
    });
    expect(status).toBe(1);
    const stop = at(
      calls.slice(at(calls, /^docker compose up -d graphdb$/)),
      /^docker compose stop graphdb$/
    );
    expect(stop).toBeGreaterThan(0);
    const start = at(calls, /^docker start websiteangular-graphdb-1$/);
    expect(start).toBeGreaterThan(at(calls, /^docker compose stop graphdb$/));
    expect(at(calls.slice(start), /^docker compose restart content-node$/)).toBeGreaterThan(0);
    expect(stdout).toMatch(/websiteangular's graph serves again \(release 98\)/);
    expect(calls.some((call) => / -f docker-compose\.yml -f /.test(call))).toBe(false);
  });

  it("never starts the other project's graph while this one's could not be stopped", () => {
    const { status, calls, stdout } = run('switch', {
      ...handover,
      STUB_UP_FAIL: '1',
      STUB_GRAPH_STOP_FAIL: '1',
    });
    expect(status).toBe(1);
    expect(calls.some((call) => /^docker start /.test(call))).toBe(false);
    expect(stdout).toMatch(/so websiteangular's is not started again/);
  });

  it("goes back, starting nothing of its own, when the other project's graph does not stop", () => {
    const { status, calls } = run('switch', { ...handover, STUB_OTHER_STOP_FAIL: '1' });
    expect(status).toBe(1);
    expect(calls.some((call) => /^docker compose up -d graphdb$/.test(call))).toBe(false);
  });

  it('rolls back to the other project’s graph from the record', () => {
    const { status, calls } = run(
      'rollback',
      { ...handover, STUB_OTHER_RUNNING: '0' },
      'host_neo4j=inactive\nprevious_project=websiteangular\nprevious_release=98\n'
    );
    expect(status).toBe(0);
    expect(at(calls, /^docker start websiteangular-graphdb-1$/)).toBeGreaterThan(
      at(calls, /^docker compose stop graphdb$/)
    );
  });

  it("removes the other project's stopped graph and its volumes at cleanup, and only once stopped", () => {
    const cleanup = { ...handover, STUB_ABSENT: '', STUB_OTHER_RUNNING: '0' };
    const taken = 'host_neo4j=inactive\nprevious_project=websiteangular\nprevious_release=98\n';
    const done = run('cleanup', cleanup, taken);
    expect(done.status, done.raw).toBe(0);
    expect(done.calls.filter((call) => /websiteangular/.test(call))).toEqual([
      'docker rm websiteangular-graphdb-1',
      'docker volume rm websiteangular_graphdb-release98-community',
      'docker volume rm websiteangular_graphdb-release99',
    ]);
    const running = run('cleanup', { ...cleanup, STUB_OTHER_RUNNING: '1' }, taken);
    expect(running.status).toBe(0);
    expect(running.calls.filter((call) => /websiteangular/.test(call))).toEqual([]);
    expect(running.stdout).toMatch(
      /websiteangular's graph \(websiteangular-graphdb-1\) runs: left as it is/
    );
  });

  it("leaves the other project's graph at cleanup when the record names no graph taken from it", () => {
    const { status, calls, stdout } = run(
      'cleanup',
      { ...handover, STUB_ABSENT: '', STUB_OTHER_RUNNING: '0' },
      'host_neo4j=inactive\nprevious_release=98\n'
    );
    expect(status).toBe(0);
    expect(calls.filter((call) => /websiteangular/.test(call))).toEqual([]);
    expect(stdout).toMatch(/names no graph taken from websiteangular/);
  });

  it("waits for the other project's graph to stop before starting it again, after an interrupted stop", () => {
    const { status, calls, stdout } = run('switch', { ...handover, STUB_OTHER_STOP_INT: '1' });
    expect(status).not.toBe(0);
    expect(stdout).not.toMatch(/already serves/);
    expect(at(calls, /^docker start websiteangular-graphdb-1$/)).toBeGreaterThan(
      at(calls, /^docker stop --time 120 websiteangular-graphdb-1$/)
    );
  });

  it("says the other project's graph already serves when the rollback finds it running", () => {
    const { status, calls, stdout } = run(
      'rollback',
      handover,
      'host_neo4j=inactive\nprevious_project=websiteangular\nprevious_release=98\n'
    );
    expect(status).toBe(0);
    expect(stdout).toMatch(/websiteangular's graph already serves/);
    expect(calls.some((call) => /^docker start /.test(call))).toBe(false);
  });

  it("stops the other project's graph on a finished switch's second run, if it runs again", () => {
    const { status, calls, stdout } = run('switch', {
      ...handover,
      STUB_ABSENT: '',
      STUB_SERVING: 'reactome/graphdb_readonly:Release99',
      STUB_MOUNTS: 'candidate_graphdb-release99',
    });
    expect(status).toBe(0);
    expect(stdout).toMatch(/the graph already serves release 99/);
    at(calls, /^docker stop --time 120 websiteangular-graphdb-1$/);
    expect(calls.some((call) => /^docker compose up -d graphdb$/.test(call))).toBe(false);
  });

  it("tries again at the next cleanup to remove what is left of the other project's graph", () => {
    const { status, calls } = run(
      'cleanup',
      { ...handover, STUB_ABSENT: '', STUB_OTHER_RUNNING: '0' },
      undefined,
      false,
      () => writeFileSync(join(scratch, 'state.taken'), 'previous_project=websiteangular\n')
    );
    expect(status).toBe(0);
    at(calls, /^docker rm websiteangular-graphdb-1$/);
  });

  it("drops the note once nothing of the other project's graph is left", () => {
    const { status } = run(
      'cleanup',
      { ...handover, STUB_ABSENT: '', STUB_OTHER_RUNNING: '0', STUB_OTHER_VOLUMES: '0' },
      undefined,
      false,
      () => writeFileSync(join(scratch, 'state.taken'), 'previous_project=websiteangular\n')
    );
    expect(status).toBe(0);
    expect(existsSync(join(scratch, 'state.taken'))).toBe(false);
  });

  it("stops, restarting nothing, when the other project's graph will not stop on a second run", () => {
    const { status, calls, stderr } = run('switch', {
      ...handover,
      STUB_ABSENT: '',
      STUB_SERVING: 'reactome/graphdb_readonly:Release99',
      STUB_MOUNTS: 'candidate_graphdb-release99',
      STUB_OTHER_STOP_FAIL: '1',
    });
    expect(status).toBe(2);
    expect(stderr).toMatch(/websiteangular's graph \(websiteangular-graphdb-1\) did not stop/);
    expect(calls.some((call) => /restart/.test(call))).toBe(false);
  });

  it("keeps the right to remove the other project's graph when a cleanup leaves it running", () => {
    run(
      'cleanup',
      { ...handover, STUB_ABSENT: '', STUB_OTHER_RUNNING: '1' },
      'host_neo4j=inactive\nprevious_project=websiteangular\nprevious_release=98\n'
    );
    expect(readFileSync(join(scratch, 'state.taken'), 'utf8')).toBe(
      'previous_project=websiteangular\n'
    );
  });

  it('says to roll back when a hand-over stopped part way', () => {
    const { status, stderr } = run(
      'switch',
      { ...handover, STUB_OTHER_RUNNING: '0', STUB_GRAPH_RUNNING: 'false' },
      'host_neo4j=inactive\nprevious_project=websiteangular\nprevious_release=98\n'
    );
    expect(status).toBe(2);
    expect(stderr).toMatch(
      /a hand-over from another project's graph stopped part way .*: run rollback/
    );
  });

  it('refuses a previous project compose would not take, before changing anything', () => {
    const { status, calls } = run('switch', { ...handover, PREVIOUS_GRAPH_PROJECT: 'Beta Site' });
    expect(status).toBe(2);
    expect(calls).toEqual([]);
  });

  describe('the record, one per project', () => {
    it('is taken in as before by the only project with a graph on the host, its container or none', () => {
      for (const projects of ['websiteangular', '']) {
        const { stdout, status } = run(
          'rollback',
          {
            STUB_ABSENT: projects ? '' : 'graphdb',
            STUB_GRAPH_PROJECTS: projects,
            STUB_PORT: '1',
            NEXT_RELEASE_STATE: '',
            NEXT_RELEASE_STATE_DIR: folder,
          },
          undefined,
          false,
          () => {
            fresh();
            writeFileSync(join(folder, 'state'), 'host_neo4j=active\n');
          }
        );
        expect(status, `${projects}: ${stdout}`).toBe(0);
        expect(stdout).toMatch(/moved to .*websiteangular\.state/);
        expect(stdout).toMatch(/host database listening/);
      }
    });

    it('is not taken in while another project on the host has a graph container', () => {
      const { stdout } = run(
        'rollback',
        {
          COMPOSE_PROJECT: 'candidate',
          STUB_GRAPH_PROJECTS: 'websiteangular',
          STUB_ABSENT: 'graphdb',
          NEXT_RELEASE_STATE: '',
          NEXT_RELEASE_STATE_DIR: folder,
        },
        undefined,
        false,
        () => {
          fresh();
          writeFileSync(join(folder, 'state'), 'host_neo4j=active\n');
        }
      );
      expect(stdout).not.toMatch(/moved to/);
      expect(readFileSync(join(folder, 'state'), 'utf8')).toBe('host_neo4j=active\n');
    });

    it('takes in a record of what ran left on its own', () => {
      // A switch reads it: only content-node ran, so java-library is not started.
      const { stdout, calls } = run(
        'switch',
        { NEXT_RELEASE_STATE: '', NEXT_RELEASE_STATE_DIR: folder, STUB_STOPPED: 'java-library' },
        undefined,
        false,
        () => {
          fresh();
          writeFileSync(join(folder, 'state.running'), 'release=99\ncontent-node\n');
        }
      );
      expect(stdout).toMatch(
        /what ran when a switch began moved to .*websiteangular\.state\.running/
      );
      expect(existsSync(join(folder, 'state.running'))).toBe(false);
      expect(calls.some((call) => /java-library/.test(call) && /restart|up -d/.test(call))).toBe(
        false
      );
    });

    const folder = join(scratch, 'records');
    const fresh = () => {
      rmSync(folder, { recursive: true, force: true });
      mkdirSync(folder, { mode: 0o700 });
    };
    const perProject = { NEXT_RELEASE_STATE: '', NEXT_RELEASE_STATE_DIR: folder };

    it("is kept under the project's name", () => {
      const { status } = run('switch', { ...handover, ...perProject }, undefined, false, fresh);
      expect(status).toBe(0);
      expect(readdirSync(folder).sort()).toEqual(['candidate.state']);
      expect(readFileSync(join(folder, 'candidate.state'), 'utf8')).toMatch(
        /^previous_project=websiteangular$/m
      );
    });

    it('takes in the single record of before, for a project that takes the graph from none', () => {
      const { status } = run('check', { ...perProject, STUB_UID: '0' }, undefined, false, () => {
        fresh();
        writeFileSync(join(folder, 'state'), 'host_neo4j=inactive\nprevious_release=98\n');
        writeFileSync(join(folder, 'state.running'), 'release=99\ncontent-node\n');
      });
      expect(status).toBe(0);
      // check reads only; the record moves at the first step that writes.
      expect(readdirSync(folder).sort()).toEqual(['state', 'state.running']);
      const switched = run('rollback', { ...perProject }, undefined, false, () => {
        fresh();
        writeFileSync(join(folder, 'state'), 'host_neo4j=inactive\nprevious_release=98\n');
      });
      expect(switched.stdout).toMatch(
        /the record of what served before moved to .*websiteangular\.state/
      );
      expect(existsSync(join(folder, 'state'))).toBe(false);
    });

    it('hands that record to the project it takes the graph from, never taking it', () => {
      const { status } = run('switch', { ...handover, ...perProject }, undefined, false, () => {
        fresh();
        writeFileSync(join(folder, 'state'), 'host_neo4j=active\n');
      });
      expect(status).toBe(0);
      expect(existsSync(join(folder, 'state'))).toBe(false);
      expect(readFileSync(join(folder, 'websiteangular.state'), 'utf8')).toBe(
        'host_neo4j=active\n'
      );
      expect(readFileSync(join(folder, 'candidate.state'), 'utf8')).not.toMatch(
        /host_neo4j=active/
      );
    });
  });
});
