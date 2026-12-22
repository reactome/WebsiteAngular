# The deploy key and its forced command

How a server is set up so the release pipeline's deploy key can run
[`deploy-release.sh`](deploy-release.sh) there and nothing else (spec 035, research R4;
the requests it accepts are in
[contracts/deploy-command.md](../../specs/035-release-pipeline/contracts/deploy-command.md)).
Done once on dev and once on production, by a person with root on the server.

Everything in angle brackets is the server's, and stays on the server: the deploy
account's name, the release server's address, the checkout's folder, the settings'
values. Only the script's own place, `/opt/reactome-deploy-release/`, is fixed here: the
script names it, so that neither the caller nor the environment can choose what runs.

## What is trusted, and why

The key has no passphrase, and the root half of the script runs, as root, code from the
commit it deploys (that commit's `next-release.sh`, compose file and Dockerfiles). So:

- the key reaches only the deploy account, only from the release server, and only the
  installed script (§2);
- the deploy account can run, as root, only the installed script (§4);
- the installed script, its settings, its state folder and the checkout are root's alone
  (§3, §5): whoever can change any of them can run anything as root;
- the script itself accepts only `<release> <step>`, a commit only on `main`'s history,
  and only when its own bytes are that commit's copy (§6).

## 1. The deploy account

```sh
sudo useradd --system --shell /bin/sh --home-dir <deploy-user's home> <deploy-user>
# Its home root's, and empty but for .ssh: the account cannot change its own key
# line, nor leave a startup file for its shell to read before the forced command runs.
sudo install -d -o root -g root -m 0755 <deploy-user's home> <deploy-user's home>/.ssh
```

Its shell is `/bin/sh`: sshd runs the forced command through the account's shell, and
bash, run that way, reads the account's `.bashrc` first. The home stays root's for the
same reason: PAM's `pam_env` (with `user_readenv`, as Ubuntu's sshd has it) reads the
account's `.pam_environment`, which could set `BASH_ENV` for the script.

## 2. The key line

The key is an ed25519 key made for this alone, with no passphrase; its private half is
only in Jenkins' credential store (`release-deploy-key`,
[contracts/jenkins-job.md](../../specs/035-release-pipeline/contracts/jenkins-job.md)).
In `<deploy-user's home>/.ssh/authorized_keys`, root-owned, mode 0644, one line:

```text
restrict,from="<the release server's address>",command="/opt/reactome-deploy-release/deploy-release.sh" ssh-ed25519 <the public key> <comment>
```

- `restrict`: no forwarding, no terminal, no `.ssh/rc`;
- `from`: the key is refused from anywhere else;
- `command`: every connection runs the installed script, whatever the caller asked; what
  it asked is in `SSH_ORIGINAL_COMMAND`, which the script matches whole against the
  grammar, and never runs.

The server's sshd must not take the caller's environment, nor find keys anywhere the
account can write. Ask it as it applies to this account and this caller (a `Match` block
can change any of these), with
`sudo sshd -T -C user=<deploy-user>,addr=<the release server's address>,host=<its name>`:

- `permituserenvironment no`, and `acceptenv` naming at most `LANG` and `LC_*` (the
  script sets its own locale): a `BASH_ENV` taken from the caller would be read before
  the script's first line;
- `authorizedkeysfile` naming only files in the root-owned `.ssh` (the default
  `.ssh/authorized_keys .ssh/authorized_keys2` is fine), `authorizedkeyscommand none`, and no
  `forcecommand`.

## 3. The script and its settings

Outside the checkout, root-owned, from the commit the server is about to deploy (a
commit on `main`: the second command says nothing if it is):

```sh
sudo install -d -o root -g root -m 0755 /opt/reactome-deploy-release
git clone --quiet --no-checkout <this public repository's https:// clone address> <a clone of your own>
git -C <a clone of your own> merge-base --is-ancestor <commit> origin/main || echo 'not on main'
git -C <a clone of your own> show <commit>:deploy/release/deploy-release.sh > <a file of your own>
sudo install -o root -g root -m 0755 <that file> /opt/reactome-deploy-release/deploy-release.sh
sudo install -o root -g root -m 0600 /dev/null /opt/reactome-deploy-release/settings
sudoedit /opt/reactome-deploy-release/settings
```

The settings are one `KEY=value` a line, the keys in
[contracts/server-settings.md](../../specs/035-release-pipeline/contracts/server-settings.md);
for `check`:

```text
TARGET=<dev or production>
STATE_DIR=<the state folder>
S3_PREFIX=s3://<bucket>/<release prefix>
REPOSITORY=<this public repository's https:// clone address>
REGISTRY=<the registry and path the published images are under, as compose's REGISTRY>
```

The state folder holds the script's record and its own copy of the repository. It is
outside the checkout, and it and every folder above it are root's and writable by no one
else (as `next-release.sh`'s state folder is); make it before the first request:

```sh
sudo install -d -o root -g root -m 0700 <the state folder>
```

The script reads the file and never runs it, and fails (exit 1) on one another account can
read or write, an unknown key, a key twice, or a value with a space, quote or `$`. It names
no value in what it prints (that goes to the Jenkins log).

## 4. The sudo line

`sudo visudo -f /etc/sudoers.d/reactome-deploy-release`:

```text
<deploy-user> ALL=(root) NOPASSWD: /opt/reactome-deploy-release/deploy-release.sh ^[1-9][0-9]{0,3} (check|stage|switch|rollback|cleanup|status)$
```

That is the script's grammar, as sudo 1.9.10 and later read a regular expression in a
command's arguments (`sudo --version`); within one, only `#` would need escaping. Older
sudo (Ubuntu 22.04 has 1.9.9) refuses the line or never matches it; there, give the path followed by `*`; the script's root half checks its two words again either way, so the
sudo line is never what stands between the key and anything else. Keep sudo's default
`env_reset`: nothing of the deploy account's environment reaches the root half.

Check it as the deploy account, `sudo -u <deploy-user> sudo -n -l`: besides the
matching `Defaults`, it lists that command and nothing else.

## 5. The checkout

The compose project's checkout is root's and writable by no one else, and so is every
folder above it (one an account could write is one it could swap the checkout out of):
from `stage` on, root runs what it holds (`next-release.sh`, the compose file, the
Dockerfiles it builds).

```sh
sudo chown -R root:root <checkout>
sudo chmod -R go-w <checkout>
```

`CHECKOUT` in the settings is a link to it, which each switch moves to the release's
tree in the state folder (§7, §8) and a rollback moves back; compose is run through the
link, so its containers keep one project folder. Make the link once, root's, in a
folder writable by no one else:

```sh
sudo ln -s <checkout> <the serving link>
```

The search index Solr serves (`SOLR_CORE_DIR`) and the two analysis files Tomcat reads
(`ANALYSIS_DATA_LINK`, `EXPERIMENTS_LINK`) are links the same way: make each a link to
what serves now before the first switch.

`check` does not touch the checkout. It fetches `main` and the commit into a bare
repository of its own, in the state folder (§6): git, run as root in a repository
another account could write, would take that account's configuration, hooks and
replaced objects as its own, and with them its word for what `main` is.

## 6. What `check` does, and what it needs

1. Reads release `<NN>`'s manifest for `TARGET` from `S3_PREFIX/<NN>/website/` with the
   AWS command line (the server's instance role; no key on the server).
2. Fetches `main` into its own repository in the state folder (made on first use; it
   refuses one with anything in it another account owns or can write, and reads no
   system or global git configuration, hook, replace ref or graft), and takes `main`'s
   `tools/release-check/manifest.ts` from it: never the checkout's, and never the
   commit's, which is not yet known to be on `main`.
3. Reads the commit the manifest names, from the one line a manifest as written has for
   it (else exit 66), fetches it, and refuses it (exit 66) unless it is on `main`'s
   history: a pull request's head, which the repository serves by id, is refused, and no
   image is pulled or run for it.
4. Compares its own bytes with the commit's `deploy/release/deploy-release.sh`, and
   refuses (exit 65) if they differ (§8). So only a commit whose script is the installed
   copy, byte for byte, chooses an image to pull and run.
5. Checks the manifest with that validator, run on the node of the release's own
   content-node image at the commit's tag, `<REGISTRY>/content-node:<commit>` (the image
   `stage` pulls for the commit; pulled here if the server does not have it yet, and
   removed again if the manifest is then refused). `REGISTRY` must be the `.env`'s
   `REGISTRY`, which compose pulls from. The image is refused (exit 66) unless its
   revision label is that commit, a check that the tag and the image agree, not proof of
   where the image came from (anyone who can tag images here could set the label). It
   is run by its id, as nobody: the file mounted read-only, with no network, a read-only
   root, every capability dropped, no new privileges, and neither the image's entry point
   nor its node options. The validator takes the manifest only byte for byte as written
   and prints it; the script reads only what it printed, and refuses it (exit 66) unless
   the commit printed is the one the image was chosen by. A check that fails without
   naming a problem fails the step (exit 1) rather than refusing the manifest.

Then the disk: what `stage` will add against what is free, refused (exit 67, saying
both in bytes and GB) when it would not fit. The need is what the release on the stack
took, as Docker and the disk report it: the stack's published images at its tag, its two
builds and its graph's read-only image (each image once by id; images sharing layers
are each counted whole, so the need errs large), and its graph's volume; plus the
manifest's files (each archive as much as the same kind took unpacked for that release,
else three times its size, and the largest file once more while it is downloaded), all
times `DISK_MARGIN` (from 1 up; 1.2 unless set). Where no release is on the stack yet,
`BASE_NEED_BYTES` (what a release's images and graph took on dev's host) stands in for
the images and graph. Docker's folder and `RELEASES_DIR` are counted together when on
one device, else each against its own. What this release's stage recorded done (its
images at the commit, its graph, each file) is not counted again. What cannot be measured
fails the step (exit 1) rather than counting as nothing. Not counted, and left to the
margin: the tree and git's objects in the state folder, and docker's build cache. So
`check` needs `COMPOSE_PROJECT` and `RELEASES_DIR` too.

`stage` does the same first.

## 7. What `stage` does, and what it needs

Everything the release needs on the server, while what serves serves on: it starts,
stops and restarts nothing, and moves no link a service reads. Each part already done is
said so and skipped, so a `stage` run again (after a failure, say) picks up where it
stopped. Its settings, besides `check`'s:

```text
CHECKOUT=<the serving checkout>
COMPOSE_PROJECT=<its compose project>
RELEASES_DIR=<where release-numbered folders are unpacked>
CONTENT_NODE_ENV_FILE=<content-node's credentials file>
SERVICE_OWNERS=search=<user>:<group>,analysis=<user>:<group>,files=<user>:<group>
```

`RELEASES_DIR` is root's and writable by no one else, as the state folder is.

The credentials file is content-node's, and must give its search what it needs, else
the step fails (exit 1) before it pulls anything: a non-empty `SOLR_URL`, an `http(s)`
URL carrying no credentials, and `SOLR_USER` and `SOLR_PASSWORD` both or neither.
Without them content-node answers its health but every search with a 500, which only
the smoke tests after a switch would find. The file is read once (at most 1 MiB, within
5 s; a regular file, never a FIFO or device) and parsed as content-node parses it, and
the keys missing are named, never a value. The serving `.env` must name the same file in
its own `CONTENT_NODE_ENV_FILE`, on one line (else exit 1): compose mounts content-node the file the
`.env` names, for the switch's `up` and for any run after it, so a different one would
leave the check reading another file than content-node's. `switch` checks the same,
before anything moves; `rollback` does not, so the way back never depends on it.

The serving `.env` must also set `PSICQUIC_CACHE_DIR` and `CUSTOM_INTERACTORS_DIR`, each
on one line, to the absolute path of a folder that is there, written plainly (no `${...}`,
no spaces) (else exit 1, at `stage` and at `switch`, naming the key): every deployment routes the interactor operations to content-node
(spec 033), and compose mounts its two folders only when they are set. Unset, every
PSICQUIC query goes to the third-party services uncached, and every custom interactor
upload and token read answers 503. `rollback` does not check them.

1. **The tree.** A worktree at the commit, made by git in the script's own repository in
   the state folder (`<state folder>/trees/<commit>`), never with the checkout's `.git`:
   another account may be able to write that, and git run as root there takes its
   configuration and hooks as root's. One changed since it was made is made again. The
   commit's `docker-compose.yml` must name graph release `<NN>` (else exit 66).
2. **Its settings.** The serving checkout's `.env`, with `IMAGE_TAG` set to the manifest's
   tag and `RELEASE_FILES_DIR` and `DIAGRAM_FILES_DIR` to the release's folder
   (`<RELEASES_DIR>/<NN>/files` and its `diagram`), and its `docker-compose.override.yml`
   (or none, if the checkout has none), copied into the tree. Both must be root's and
   writable by no one else, and not links (else exit 1): compose, run as root, does what
   they say. The checkout itself is only read.
3. **The images.** `docker compose pull --ignore-buildable` in the tree, with the compose
   files the `.env`'s `COMPOSE_FILE` names (plain, unquoted, colon-separated paths in the
   tree; any other form, or `COMPOSE_PATH_SEPARATOR`, fails the step), else compose's
   default; the commit's
   `next-release.sh fill` (the graph's read-only image and its volume, no graph started);
   java-library and pdf-export built one at a time under the commit's own name
   (`<project>-<service>:<commit>`, by a compose file the script adds to the tree's), never
   under compose's serving name, which only the switch moves. On production the
   manifest's tag is the release's, `Release<NN>`, made on the day by spec 032's
   workflow, so it may not exist yet: production pulls the commit's images (`IMAGE_TAG`
   set to the commit for the pull alone), the images that tag is copied from by digest;
   the tree's `.env` keeps `Release<NN>`.
4. **The files.** Each file in the manifest downloaded into `<RELEASES_DIR>/.incoming-<NN>`,
   checked against its size and SHA-256 (else exit 66, nothing unpacked), then put in the
   release's folder for its kind: the search index in `<NN>/search` and the release's
   files in `<NN>/files`, folders of their kinds' owners, unpacked by `tar` running as that
   owner, never as root; both analysis files in `<NN>/analysis`, a folder root keeps,
   under their names in S3 (which must differ), each made its owner's in root's download
   folder and moved in whole. `<NN>` itself is root's alone. The two archives are `.tar`,
   `.tar.gz` or `.tgz` (else exit 66). `SERVICE_OWNERS` never names root.
   A file staged before with another checksum is refused (exit 68), as it may be what
   serves; so is one already there that this script did not stage (a server set up by
   hand, say): move it away first. All four are checked before any is touched. One a stopped `stage` left half done is made again.

It ends `staged <NN> <tag>`, and records it for the switch.

## 8. What `switch` and `rollback` do

`switch` acts only on a release `stage` finished at the commit the manifest names (else
exit 68). Its settings, besides `stage`'s:

```text
SOLR_CORE_DIR=<the link Solr serves its index through>
SOLR_UNIT=<Solr's unit>
TOMCAT_UNIT=<Tomcat's unit>
ANALYSIS_DATA_LINK=<the link the analysis service reads its data through>
EXPERIMENTS_LINK=<the link it reads the experiments file through>
ANALYSIS_RESULTS_DIR=<the analysis service's results folder>
BETA_PROJECT=<dev only: beta's compose project>
PREVIOUS_GRAPH_PROJECT=<dev's first release only: the project whose graph served>
OLD_WEB_UNIT=<production's first move only: the old web server's unit>
HOST_GRAPH_UNIT=<production's first move only: the host graph database's unit>
```

0. On production, before anything moves, the release's tag (FR-005): the git tag
   `Release<NN>` must name the manifest's commit (asked of the repository by
   `ls-remote`, an annotated tag peeled), and every image of the registry the release's
   compose files name must be pulled at `Release<NN>` as the very image `stage` pulled at
   the commit (the same id, the digest of its content). Until spec 032's workflow has made
   the tag, the switch is refused (exit 66), changing nothing; it then runs at that tag.
   dev runs at the commit's tag, and is not checked for one.
1. It records what serves (the server record in the state folder, root's alone: the
   tree, the image tag, the release content-node answers, the four links' targets, the
   releases folder's `current-*` links, java-library's and pdf-export's serving images)
   and keeps the serving `.env`.
2. It writes the release's `.env` in its tree (the serving one, with `IMAGE_TAG` and the
   files folders the release's, and `RELEASE_LIVE` the release and the day, in UTC, it
   goes live: `<NN>:<YYYY-MM-DD>`, which compose gives content-node and the site's release
   line shows in place of the graph's own date, specs/035 T084; `stage` leaves it out, and
   a rollback's kept `.env` brings back the day of the release before), moves `CHECKOUT` to the tree, java-library's and
   pdf-export's serving tags to the commit's builds, the search index and both analysis
   links to the release's files, and `current-search`, `current-analysis` and
   `current-files` in `RELEASES_DIR` to the release's folders (beta's `.env` names
   these); empties the analysis results; restarts Solr.
3. The commit's `next-release.sh switch` (the graph; it restarts Tomcat and the services
   that hold the release), then `docker compose up -d` of every service but the graph (which `next-release.sh` alone starts
   and stops) through `CHECKOUT`, until
   content-node answers the release; then until a search asked of content-node itself
   (`/ContentService/search/query`) finds entries, which needs Solr, restarted in step 2,
   to serve the new index (at most 30 tries 10 s apart; else it rolls back).
4. With `BETA_PROJECT`, restarts beta's content-node, java-library, render and
   pdf-export, those that run, and nothing else of beta's.

`CHECKOUT`, `SOLR_CORE_DIR` and both analysis links must be links (else exit 1: one that
is a file or folder would be replaced, and lost); `CHECKOUT`'s folder must be root's;
`ANALYSIS_RESULTS_DIR` a real folder at least two levels down. The compose runs and
`next-release.sh` all go through `CHECKOUT`, so they see one project folder. The switch
checks that content-node answers the release and that its search finds entries; the
pipeline's smoke tests check the rest. A rollback waits only for content-node to answer:
the release it goes back to served before, and a rollback that also waited on Solr could
be held up by the very fault it is undoing.

The record says where the switch stands (`switching`, `switched`, `rolling-back`,
`rolled-back`) and whether the graph's switch was started. If anything fails once the
first link has moved, the switch goes back by itself, as `rollback` does, and exits 1. A
second `switch` after an interruption finishes the same switch; a switch to another
release or commit while one is not finished is refused (exit 68): roll it back first.
Restaging the release that serves changes nothing.

### Production's first move off the old stack

With `OLD_WEB_UNIT` and `HOST_GRAPH_UNIT` set (both or neither, else exit 1), `switch`
is research R7's first move: both units must be active (else exit 1, nothing moved: the
two settings come out once the first move is done), and are recorded. Then, as above,
the links and tags move, and:

1. the commit's `next-release.sh switch`, told the host graph database's unit, stops and
   disables that database, then starts the graph container, then restarts Tomcat; the
   stack's services are not running, so it restarts none (FR-019's first half). The
   switch then checks the host database no longer runs (never two graphs);
2. every service but the graph and nginx comes up, on the graph container, until
   content-node answers the release;
3. the old web server is stopped and disabled, and only then nginx is started on the
   public ports; it must stay up (running, its restart count unchanged) for 15 seconds
   (FR-019's second half).

Any failure rolls it back. Its rollback, by the units the record names (whatever the
settings say by then), stops the stack's services, nginx with them; enables and starts
the old web server; then `next-release.sh rollback`, told the host database's unit,
stops the graph container before it starts that database (FR-020); then the links, the
`.env` and Tomcat and Solr as above. The stack is not brought up again, and the
rollback is done only when the host database runs again. An interrupted first move is
finished as it began. Without the two settings, a host whose `neo4j` unit is active is
refused (exit 1): its graph would be taken for the one a rollback goes back to.

`rollback` puts back what the record says served: first the graph, by `next-release.sh
rollback` from the switched tree, while the graph is not as it was before the switch
(this project's graph container, and at a hand-over the other project's, compared with
their state recorded before the switch: one that ran runs the same image again; one that
did not run does not run, or runs the image it had, unless that is the release switched to).
A change to the graph's compose definition takes effect at a graph release, when
`next-release.sh` starts the graph: never at a site-only release. A graph that never had to move (this
project's container already ran the release: a site-only release) is never asked to
move; one that moved is asked again at each rollback until it is back (at the first
move, the host graph database running again too). Read from the
containers, not from `next-release.sh`'s exit code, which is 1 also when it changed
nothing; then the kept `.env` (kept per switch in the
state folder), the links, the images' tags (the images that served are kept under
`<project>-<service>:before-<commit>` until cleanup), Tomcat and Solr restarted,
`docker compose up -d`, beta's restarts. Every part is tried; it is recorded as done
only when all went through, so a rollback that failed part way is done in full by the
next. A part that fails every time keeps every switch refused: fix the part it names,
then run `rollback` again. beta not restarting fails a rollback, but not a switch that
worked: the switch says so, for a person to restart them.

### The long steps, `status` and `cleanup`

`stage`, `switch`, `rollback` and `cleanup` run detached from the connection: the
request answers `started <step> <NN>` at once, and the step runs in a session of its own,
so a dropped connection never stops a switch half way. One step runs at a time on a
server: a lock in the state folder, held for the step's whole length; a request while it
is held (`check` too) is answered 75, naming the step that runs. `status` is never
refused: it says what serves (`serving <NN> <tag>`, by the record's state: after a
rollback, what was put back; an unfinished switch or rollback as such), what is staged
and not serving (`staged <NN> <tag>`), and the last long step's state (`running`,
`done`, `failed` with its exit code, or `interrupted` when it is recorded running but
nothing holds the lock: a reboot, say) and its last lines. A step killed by a signal is
recorded failed with the signal's code, never done. The steps' own commands' errors
are kept apart, not in what `status` prints.

`cleanup`, for the release serving only, switched to and finished (else exit 68), once
a person has accepted it: first the record gives up the rollback (so a cleanup stopped
part way never leaves a rollback into what it removed); then it removes the earlier
releases' folders in `RELEASES_DIR` (never one a serving or `current-*` link resolves
into: beta reads those), their trees and staged records, the builds of other commits and
the images kept for a rollback, the stack's published images at other tags (only the
stack's own names; docker keeps one a container uses), and, by `next-release.sh
cleanup`, the earlier graphs. A release staged after the one serving keeps its folder,
tree, builds and images, and the graphs are then left as they are.

## 9. Updating the installed copy (exit 65)

`refused: the installed script is not commit <commit>'s` means the commit's
`deploy/release/deploy-release.sh` is not the installed copy, byte for byte: usually it
changed on `main` since it was installed here, but an older commit's copy is refused
too. A change to it changes what the key can make root do, so it reaches a server only
through a person, and never backwards:

1. read what changed, in a clone of your own (§3):
   `git diff <installed commit> <commit> -- deploy/release/deploy-release.sh`, the
   installed commit being the one whose copy has the installed copy's `sha256sum`;
2. if the commit's copy is newer than the installed one, install it as in §3 (the
   settings stay); never install an older copy over a newer one: release a newer commit
   instead;
3. run the pipeline again.

## 10. Trying it

From the release server, [quickstart §2](../../specs/035-release-pipeline/quickstart.md):
`'<NN> status'` answers, the ten hostile forms each exit 64, and the same key from any
other machine is refused by sshd. Each request, allowed or refused, is in syslog under
`deploy-release` (`journalctl -t deploy-release`).

A request that sudo itself refuses (no sudo line, or one that does not match) exits 1
with sudo's own message, as a failed step does; `sudo -n -l` as the deploy account shows
which.

## 11. The pipeline that sends the steps

The release server's Jenkins job runs [`Jenkinsfile`](Jenkinsfile), from `main`
([contracts/jenkins-job.md](../../specs/035-release-pipeline/contracts/jenkins-job.md)).
The file is thin, by rule: it holds the job's parameters, its credentials by id, the
stages and their order, the approval and what is archived, and nothing else. It sends no
mail: a run's result, logs and reports are on its Jenkins page. Every check
and every request is a script here with a spec of its own, which a stage runs on one line,
so whatever later replaces Jenkins runs the same scripts in the same order:

- [`check-release.sh`](check-release.sh), the Check stage's checks: the release and
  commit well formed, the commit on `main`, its compose file naming the release's graph,
  each image it pulls published at the commit, and the release's folder on the download
  site (the Check stage runs after the release's last step has published it);
- [`upload-files.sh`](upload-files.sh), the rest of the Check stage: the four files the
  servers' `stage` takes, packed and uploaded from the release server to the release's
  `website` folder in S3 (the only folder the servers may read): the search index's core
  folder (the level the servers' `SOLR_CORE_DIR` links to, not served while it is packed) as `solr-index.tar.gz`, the two analysis files whole, and only `diagram/`, `ehld/` and
  `figures/` of the files folder (each a folder, not a link to one, which tar would pack as
  a link) as `release-files.tar.gz` (the Fireworks layouts are
  retired, the species overview being Reacfoam, and not shipped); each one's
  size and SHA-256 read before its upload and its size asked of S3 after; then both
  manifests, written by `tools/release-check/manifest.ts` from those copies, checked
  again, and put beside them. The release server has no Node.js and runs no tool on its
  host but docker, git, ssh and the shell's own (spec 035 research R20,
  [`host-tools.spec.ts`](host-tools.spec.ts)): `manifest.ts` runs on the node of the
  release's content-node image at the commit (`<REGISTRY>/content-node:<commit>`, pulled,
  refused unless its revision label is the commit, run by its ID with no network, a
  read-only root, no capability and no new privilege, as the invoking user, the
  checkout's `tools/release-check` and the run's folder mounted read-only), as `check`
  runs it on the servers (§6); every AWS call runs in the AWS CLI's official image, by
  version and digest from [`tool-images.env`](tool-images.env), with the host's network
  so the instance role answers (no credentials passed; `AWS_REGION` and
  `AWS_DEFAULT_REGION` passed in when set), the one file it uploads mounted read-only.
  By hand, see [Running `upload-files.sh` by hand](#running-upload-filessh-by-hand);
- [`remote-step.sh`](remote-step.sh), each step sent to a server with the deploy key
  (§2), its host key checked against the job's file: a short step answers; a long one is
  polled through `status` until the server records it done (0), failed or interrupted
  (1); a refusal's code (64 to 75) is the script's own.
- [`release-checks.sh`](release-checks.sh), the checks stage after a switch, one mode a
  line, each from a tree of the commit in Playwright's image (at the version the commit's
  release-verification workflow names), the site asked for by its name at its origin's
  address: `smoke` (`tools/release-check/smoke.ts`, as the server its caller names in `TARGET`: `dev`, `production` or `release-server`, with no default, since the checks differ by server: ReactomeGSA's delivery gates dev's and the release server's runs and only warns on production, and the chat's gates only the release server's), `suite` (`npm run e2e:release`, every
  release check but the external-link report: either failing ends the run before any
  approval) and `external-links` (that report alone, which the Jenkinsfile runs under
  `catchError`, so it marks the run unstable at worst, never catching an abort). The suite's and the external-link report's Playwright reports are
  archived; the smoke tests' result is in the run's log. The image's node must be at least
  the one `.nvmrc` names, or the step fails saying so; the origin's address is IPv4 (docker's
  default network has no IPv6). The job runs its steps on the docker host itself.
- the approval, the one stage that is not a script: Jenkins' `input`, which only the
  approvers' group (the `release-approvers` credential) may answer, for 72 hours, naming
  the release, the commit and where dev's reports are, and reminding the approver to make
  the release tag first (the "Tag release images" workflow). Every stage that touches
  production is inside the `Approval` stage, after the question, so a run declined, timed
  out or aborted leaves production untouched. The Check stage refuses an empty group,
  which would leave the question open to anyone who can run the job.
- [`check-release-tag.sh`](check-release-tag.sh), the Release tag stage after the
  approval: the git tag `Release<NN>` names the commit, and every image the commit's
  compose file pulls is at `Release<NN>` the manifest it is at the commit. It checks the
  tag, never makes it; production's own `switch` checks it again.
- production's stages, inside `Approval` after the release tag: `production` sends
  `check`, `stage` (a stage done days ahead, `ACTION=stage-production`, is said done part
  by part) and `switch` under the `release-production` lock;
  `production checks` runs [`production-checks.sh`](production-checks.sh) `smoke`, the
  smoke tests, which roll production back at once when they fail, asking no one, and end
  the run; then the release checks (`release-checks.sh suite`), whose failure marks the
  run failed and goes on; then the external-link report, unstable at worst. Only when the
  release checks failed, `keep or roll back` asks an approver (the approvers' group, 72
  hours) whether to keep the release or roll it back, and `production-checks.sh decide`
  does what was answered: kept, the run goes on, failed; rolled back, it ends. Unanswered,
  the run ends and the release keeps serving. A rollback is never sent from the
  Jenkinsfile itself, only by `production-checks.sh` for one of those two reasons.
- [`finish.sh`](finish.sh), the Finish stage: prints what is left for a person (the edge
  cache purged, then warmed with `tools/content-node/warm.ts` at the release, run in the
  release's content-node image since the release server has no node, then the two
  cleanups once the release is judged good). It sends no mail and does none of it.
- `ACTION` picks the stages, each top-level stage's `when` naming the actions it runs for:
  `release` runs all of the above; `stage-production` runs Check and then sends `stage`
  alone to production (days ahead: it changes nothing that serves, so no approval);
  `rollback-dev`, `rollback-production`, `cleanup-dev` and `cleanup-production` each send
  their one step to their one server under its lock, by `RELEASE` alone, and nothing
  else (no Check: each empties the run's folder itself). The server refuses a rollback
  or cleanup of a release that is not its last switch's.
- Once production is staged ahead, its four sources stay as they are until the release
  run. That run's Check packs and uploads them again, as every Check does, and the same
  sources pack to the same bytes, so production's `stage` finds each file staged with
  its checksum and is said done. A source changed in between (an index built again, a
  figure added) packs to another checksum, which production's `stage` refuses (exit 68,
  "staged with other contents"), after the approval and with dev already on the new
  files. So if a source must change after `stage-production`, a person removes
  production's stage of that release first and `stage-production` is run again, before
  the release run. The release run does not reuse the earlier run's manifests instead:
  production would then be given other files than dev, the ones tested.

### Running `upload-files.sh` by hand

On the release server, from a checkout of `main` (its `tools/release-check` and
`tool-images.env` are what run), as a user who may run docker, with the job's settings
given as environment variables, never written in a file here:

```sh
S3_PREFIX='s3://<bucket>/<release prefix>' \
FILE_SOURCES='solr-index=<the search index core folder>
analysis-data=<the analysis data file>
analysis-experiments=<the experiments file>
release-files=<the release files folder>' \
WORK='<a folder of this run, on a disk with room for the packed index and files>' \
REGISTRY='<registry host>/<path>' \
  deploy/release/upload-files.sh <release> <commit> <run number>
```

`<release>` is the release number (`99`), `<commit>` the 40-character commit of `main`
being released, and `<run number>` a positive number naming this run in the manifests'
`createdBy` (the Jenkins build number when the job runs it). The settings are the
credentials' values (`release-s3-prefix`, `release-file-sources`, `release-registry`);
`FILE_SOURCES` is four lines, each path absolute. Before the first run, check that the
user can run docker (`docker info`), that the AWS CLI's image in `tool-images.env`
pulls and the instance role answers in it
(`docker run --rm --network host <that image> sts get-caller-identity`), and that
content-node's image is published at the commit (`check-release.sh` checks every image
the commit pulls). The listing and both manifests are left in `WORK`.

A stage that needs more than a line of shell gets a script instead;
[`Jenkinsfile.spec.ts`](Jenkinsfile.spec.ts) holds the file to this, to the contract's
parameters and credential ids, and to the stages' order. Jenkins' declarative linter
needs a Jenkins server, and is run there when the job is made (spec 035 T030). The job's
checkout must not be shallow: `check-release.sh` asks git whether the commit is on `main`'s
history, which a shallow clone cannot answer.
