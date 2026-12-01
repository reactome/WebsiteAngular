# Research: The last ContentService operations move to node

Spec: [spec.md](spec.md). The Java source cited is `reactome/content-service` at `7b9eceb` (the deployed commit, spec 010 R1) and `reactome/interactors-core` at the version that commit ships. "Measured" means measured on beta on 28 Nov 2026, with small, spaced requests.

## R1. The PSICQUIC pipeline, as the Java service runs it

The step-by-step reading, with file and line citations, is in [research-psicquic.md](research-psicquic.md). A throwaway prototype built only from that reading reproduced three live answers from beta's Java service byte for byte (127 of 127 and 59 of 59 interactors, tied scores' order included). What decides the port:

- **The deployed versions** are interactor-core 1.1.5 with micluster **1.7.14**, miscore **1.3.14** and psimitab **1.8.6**, read from the deployed jars' names. They are not the versions interactors-core's `main` names (micluster 1.9.0-SNAPSHOT, psimitab 1.10.1). The port follows the deployed ones. They are old because upgrading took time the team did not have, not by decision (the project's owner, 28 Nov 2026). Matching them first is what proves the port: they are the answers readers get today, and the only ones a port can be compared with live. Once node owns the operations there is no IntAct library left to upgrade. A later change to the scoring, such as a newer IntAct version's or asking for the whole ontology, is its own decision: a diff of the behaviour, new fixtures, and the new scores agreed with curators.
- **Per request, Java asks the registry for the resource by name** (case-insensitive; an inactive service is asked anyway), then fetches each accession's MITAB (tab 2.5) from the service, with no timeout at all.
- **Clustering:** details cluster on the resource client's own list of databases; summaries cluster on `uniprotkb,chebi`.
- **Each client reads its own score column:** `intact-miscore`, then `miscore`; `NBC` for Reactome FIs; `intact-miscore` only for ZINC. Where none is given, the MI-score is computed.
- **The MI-score as coded is not the paper's formula:**
  - Terms with no known parent count under a null key: they add 0.05 to one part and nothing to the other.
  - The arithmetic is single precision, and the score goes through `Float.toString` and back to a double.
  - A term under two parents takes whichever parent comes last in hash-map order.
- **The MI-score depends on EBI's ontology service, and on an accident there.** miscore asks the old address, which redirects to OLS4, then asks for each branch's descendants with `size=1000`. OLS4 ignores `size` and returns the first 50 terms: 50 of 73 for MI:0013, reproduced on 28 Nov 2026. The first-page snapshot matched Java 59 of 59; the full ontology matched 3 of 59. **So node's snapshot is the first page as OLS4 serves it.** When OLS fails, Java silently scores every term as unknown. Node's snapshot will not, and that goes in the register.
- **Filter, rounding and order:** `>= 0.45` before rounding to three decimals; duplicates removed by a sorted set that compares the score only; then a stable sort and a reverse. Jackson writes non-empty fields only, so an answer with no interactions has no `entities` key.
- **Java's hash-map order decides four things:** entity order and id numbering, the order of tied scores, the alias and evidence chosen, and the order floats are summed in. Node has `java-hashmap.ts` and `java-double.ts` already. The port adds JDK 11's `Float.toString` and a small model of `ConcurrentHashMap`. **For a POST of 10 or more accessions** (two threads), the order of accessions whose hashes collide depends on which fetch finishes first, so Java's own answers differ there. The parity method's Java-against-Java pair (R4) is what tells that apart from a port's mistake.
- **Errors**, each a 500 in the envelope: an unknown resource (`"<resource> not found"`); a registry failure (`"Couldn't query PSICQUIC Resources"`); an unreachable server or an HTTP error from it (`"PSICQUIC resource is not responding"`); unreadable MITAB (`"Couldn't parse PSICQUIC result"`). **A POST for details drops an accession whose fetch failed and still answers 200.** Node writes the same answer, and does not cache it (R3: partial).
- **The summary counts clusters before de-duplication,** with no swap and no rounding, as D26 found.

**Unverified:** the character set Java reads MITAB in, and how each service answers an empty accession. Both are checked when the parser is ported.

## R2. Licences, and how the port is written

**Found** (details in [research-psicquic.md](research-psicquic.md)):

- **micluster, miscore and the PSICQUIC registry client** (EMBL-EBI) declare no licence: no `LICENSE` file, nothing in their POMs, and none reported by GitHub.
- **interactors-core 1.1.5 and content-service** (Reactome's own) declare none either. reactome-parent took Apache-2.0 only in July 2025, after the deployed version.
- **psimitab:** its POM says Apache-2.0, and its repository's file says CC BY 4.0.
- **The paper** (Villaveces et al., _Database_ 2015) is CC BY 4.0.

**Decision:** a **clean reimplementation**, not a translation of the code. The port is written from the published method, from the behaviour recorded in research-psicquic.md, and from recorded Java answers kept as fixtures, as `java-double.ts` was. Every quirk that decides an answer (the null key, single-precision arithmetic, hash-map order, the first-page ontology) is implemented on purpose, named in a comment that says what breaks without it, and pinned by a fixture. No code is copied from the EMBL-EBI libraries.

**For the owner:** whether Reactome's own unlicensed code (content-service, interactors-core) may be relicensed or copied under Apache-2.0 is Reactome's decision. The reimplementation does not depend on it.

## R3. The cache, the timeout and the limits

**Decision:**

- **Where:** on disk, in a folder the deployment mounts read-write into the content service (`PSICQUIC_CACHE` inside the container, from the host's `PSICQUIC_CACHE_DIR`; unset, nothing is cached rather than anything failing). One file per cached answer, gzip-compressed, named by the SHA-256 of its key. An index of keys, sizes and expiry times is kept in memory and rebuilt from the folder at start.
- **Key:** the operation (details or summary), the resource's name **exactly as the request's path gives it** (Java writes it back as typed, so a `MINT` answer is never served to a `mint` request), and the accessions **in the order Java iterates them**: split and trimmed as Java splits them, into the `HashSet` Java builds, read in that set's iteration order (which depends on the body's order within a bucket, and so on the request). Two bodies Java would answer differently never share an entry; two that give the same iteration sequence do. The answer kept is the bytes node wrote, so a hit is byte-identical to the miss that filled it.
- **Lifetime:** one day from when the answer was made (`PSICQUIC_CACHE_SECONDS`, default 86,400). An expired answer is never served stale.
- **What is kept:** only a 200 whose every accession was answered. A failure of any kind (an error status, a timeout, an unknown resource, a details answer from which a failed accession was left out) is written to the reader and not kept, so the next request asks again.
- **In flight:** requests for the same key while the first is being made wait for it and share its answer, and its failure. There is one entry per key in a map of promises, removed when the promise settles.
- **Size:** at most `PSICQUIC_CACHE_BYTES` on disk (default 2 GiB). Past it, the least recently used answers are removed first. An answer larger than a tenth of the cap is served and not kept.
- **Timeout:** each fetch from a third-party server is given `PSICQUIC_TIMEOUT_MS` (default 30,000), and one that runs out is treated as Java treats a failed fetch (R1). For POST **details**, the accession is left out and the answer is still 200. For POST **summary** (the panel's counts, which Java reads one accession at a time through `countInteraction`) and for either GET, it is the 500 "PSICQUIC resource is not responding". Either way nothing is kept. Java has no timeout at all (D26: 135 s on an unreachable server), so this is a declared difference.
- **The whole request:** it has no timeout of its own, because a large diagram is many fetches (Java took 102 s for two accessions from MINT, R1). nginx's `proxy_read_timeout` of 300 s for content-node bounds it in practice: a details POST of more than about 40 accessions to a dead server (ceil(N / 4) × 30 s) is cut off there with nginx's 504, as Java's would be. The per-server queue is bounded too (`PSICQUIC_QUEUE`, default 200 waiting fetches a server); past it, a fetch fails at once as a timed-out one does.
- **Per-server concurrency:** at most `PSICQUIC_PER_SERVER` requests at once to any one third-party server (default 4), queued in arrival order beyond that. Java's POST details fetches with one thread for fewer than ten accessions and two otherwise (research-psicquic.md; its manager would allow up to 20), per request, with nothing shared between requests, so a burst of visitors multiplies it.
- **The registry:** node answers from its reading of the registry, re-read every five minutes (`psicquic.ts`). Java asks the registry on every request (R1) and fails with "Couldn't query PSICQUIC Resources" when it cannot. Node gives that error while its last reading failed: a registry that answers with an error leaves no list until the next reading succeeds, up to five minutes, as Java's own scheduler does for `/psicquic/resources`; a reading that times out keeps the last list. A declared difference.

**Rationale:** MINT's answer for a small pathway (1.9 KB of identifiers) was 472 KB (measured). Thirteen resources over the few hundred pathways a day's visitors open is gigabytes, which is far beyond what the service's memory should hold (spec 032 is measuring the release server's memory). Answers compress about ten to one. Disk also keeps the cache through a restart, which a release's switch makes.

**Alternatives considered:** in memory (too large, and lost on every restart); nginx's response cache keyed on the request body (it works only while the body fits nginx's buffer, it would key on the body's exact bytes rather than on the accessions, and it was set aside on 28 Nov 2026 when the endpoints were decided to move to node); the browser (it already remembers counts within one visit; this is about every other visitor).

## R4. Parity: how it is measured, and where the fallback cuts in

**Decision:**

- **Paired requests at the same moment.** The answers come from third-party servers whose data can change at any time, so a recording cannot be replayed. Each comparison sends the same request to the Java service and to node together. A difference counts only if a second, simultaneous pair from the Java service alone does not show the same difference (D26's reference-against-reference pair).
- **The sample:** 20 pathways of different sizes, from spec 015's event sample, crossed with every live resource the registry lists on the day. Both POST operations for each pair, the two GET operations for 3 accessions per pathway, and the error cases: an unknown resource, an inactive one, an empty body, an accession nothing has. Small and spaced: one pair at a time, with a pause between, run over a day if need be.
- **The comparison:** byte for byte, except for the declared differences (the timeout and the ontology snapshot, contracts/operations.md). Scores are compared as written, which is to three decimal places (R1).
- **The fallback:** if one part cannot be matched, for one resource or for all of them, node calls the Java logic for that part alone, through the library service (`deploy/java-library`). It hands over what node has already fetched and parsed, and takes back what node writes. R1 names the candidate parts. The fallback is decided per part, recorded in this file, and routed only once parity is shown through it. The library service gains only that part, at the same pinned versions (micluster 1.7.14, miscore 1.3.14, psimitab 1.8.6, recorded in `deploy/java/PINS.md`).
- **The candidates,** most likely first: the score function alone, if a single-precision edge (`Float.toString`, a one-ulp difference in `Math.log`) shows; clustering, for a resource whose MITAB is awkward (MITAB lines in, clusters out). Both are rare and untested; the parity run decides.
- **The ontology:** parity is run against a snapshot taken the same day as the comparison, so that a change at OLS is not counted against the port.

## R5. The token store

**What it is (read in the Java source):**

- One file per token, `<token>.bin`, in a folder the Java service is configured with (`TupleManager`, `utils/TupleManager.java`). Each is written with Kryo's `writeClassAndObject`, with registration not required, references on, and the standard instantiator strategy. So each file names its Java classes inside it, and only the same classes at compatible versions can read it.
- A file holds either a `TupleResult` (an upload's parsed pairs, in a `CustomResource`, with its `Summary`) or a `CustomPsicquicResource` (the name and address of a custom PSICQUIC service, with its `Summary`).
- **Two forms of token, neither random.** An upload's is the MD5 of its name followed by its content, as bytes in the service's default charset (`CustomInteractorManager.getUserDataContainer`; the deployed default charset is unverified, so T024 tests a non-ASCII upload). Uploading the same name and content again returns the stored copy (`readToken` first), with the same token. A custom PSICQUIC service's is `PSI-` followed by the product of the name's and the address's Java string hashes, after a `/` is added to an address without one (`ParserUtils.processCustomPsicquic`), so it is a signed integer (`PSI--123456`) and collisions are easy: an empty name always gives `PSI-0`. Java's `saveToken` overwrites an existing file, so a new registration can replace someone else's overlay.
- **Reading:** `POST /interactors/token/{token}` splits its body on `,`, `;`, a newline or a tab, trims each, and keeps a `HashSet`. A stored upload answers each accession from `CustomResource.get`: a radix tree of `Set<TreeInteraction>` (hash `31 × hA × hB`), copied into a `HashSet<CustomInteraction>` (hash `hA × hB`, equal whichever way round A and B are), then converted, sorted by score and reversed. Scores are not all 1.0: the extended format carries its own, and PSI-MITAB uploads are scored as R1 scores. Which duplicate survives, and the order of equal scores within a bucket, depend on the stored set's iteration order, so **the conversion must record, for each identifier, the order Java's stored set yields** (contracts/token-store.md). A custom PSICQUIC token is asked live, but not through R1's registry path: Java fetches the service's address followed by the encoded accession, with no `interactor/`, one accession after another, through the generic client, and any failure is the 500 "Error querying your PSICQUIC Resource: " followed by the exception's message (CS `GlobalExceptionHandler`).
- **An unknown token:** `TokenNotFoundException`, the envelope's 404.
- **A set read back is not iterated as it was written** (found by T017): Kryo 5.3.0's `CollectionSerializer` makes each `HashSet` again as `new HashSet<>(Math.max((int) (n / .75f) + 1, 16))`, so a set of 12, 24, 48… pairs has twice the buckets it was written with, and can yield its pairs in another order; a token read, which always reads the file, answers ties in score in the order read back. The conversion writes that order, and a new upload's `byIdentifier` must be written in it too (T023).

**Decision:**

- **A one-time conversion, by Java.** A small Java program in the library service's image reads every `.bin` file and writes one JSON file per token (contracts/token-store.md). Kryo needs the exact classes the files name: interactor-core 1.1.5's model classes (`TupleResult`, `Summary`, `CustomResource`, `TreeInteraction`, `CustomInteraction`, `CustomPsicquicResource`), concurrent-trees (the radix tree and its `AtomicReferenceArrayListAdapter`), Objenesis (the instantiator strategy) and Kryo 5.3.0. The program compiles only those model classes from interactor-core at `7513f42`, with the rest from Maven Central, so it does not need the IntAct libraries. It is run once on each server that holds a store, by whoever runs that server, and lists every file it could not convert. The conversion stops before any route moves if one fails (spec FR-009). The program is kept, not run again, until the Java service is retired.
- **Node's format:** one `<token>.json` per token in the store's folder, with no index. A read is a file read, and the token is checked against `^[0-9a-f]{32}$` or `^PSI--?[0-9]+$` before it is used in a path; the conversion reports any file that matches neither.
- **The check:** on **each** server that holds a store, every converted token is asked of both services, over the identifiers its own pairs name plus three that it does not, and the answers are compared byte for byte, before that server's route moves (spec SC-004).
- **New tokens:** made as Java makes them, in both forms. The same upload gives the same token on both services, and a re-upload returns the stored set. Neither form is unguessable, which is no worse than today, and it is what keeps old links and new uploads identical. Making tokens random is a separate decision. **One declared difference:** registering a custom PSICQUIC service whose token already names a different service is refused (409 in the envelope), where Java overwrites the other overlay.
- **Bounding the store:** Java's checker (`LruFolderContentChecker`, from `reactome/server-java-utils`, configured in content-service's `WebConfig`) removes files not read for a week, least recently read first, once the folder passes 2 GB (a 2.5 GB cap less a 500 MB margin). Node applies the same rule with the same figures, so uploads cannot fill the disk. How it learns "read" differs, and is declared below.
- **Eviction is not cheap to drive** (T023's reviews): a store at its cap (`CUSTOM_INTERACTORS_MAX_BYTES`, 2.5 GiB) removes the least recently read files, however recent, to make room, so whoever writes new files removes others'. Each client may have 32 MiB of new files stored a day (`UPLOAD_STORED_BYTES_PER_DAY`, the 429), and all clients together 1 GiB (`UPLOAD_STORED_BYTES_PER_DAY_TOTAL`, the 503). Two levers, and what each costs an attacker: **flushing the store** — to remove everyone else's files, the store's whole 2.5 GiB must be written anew, at 1 GiB a day at most: at least 2.5 days of sustained uploads at the cap, however many clients or addresses send them; **exhausting the day's total** — 1 GiB ÷ 32 MiB: at least 32 clients (distinct IPv4 addresses or IPv6 /64s), each at its own cap, and what it denies is new uploads and registrations, never existing tokens (reads, and re-uploads or re-registrations of what is stored, which no day's count refuses), until enough of the window frees (Retry-After says when). Real use is tiny: beta's whole store is 11 MB, gathered over years, and its largest real token file is 13 KB, so 32 MiB a client and 1 GiB a day refuse nobody in ordinary use. **A refusal still costs its upload once:** the day's counts are asked only once a stored copy has been ruled out, and that needs the upload's token, the MD5 of its name and content, so an upload refused for the day (the 429 or the 503) has first had its whole body read (up to `UPLOAD_MAX_BYTES`), or its address fetched, and has taken a worker's place, before it is refused; nothing is parsed or written for it. `UPLOAD_RATE_PER_MINUTE`, `UPLOADS_AT_ONCE_PER_CLIENT` and the bound on uploads under way and their bytes, all asked before the body, are what hold that cost down.
- **Declared differences of the store** (T020; T026 puts each in the register):
  - **The 409**, above.
  - **Access time set by node.** Java learns "read" from the file system's access time, which the kernel moves only as the mount allows. With `relatime` (the usual default) Java's time lags a read by up to a day, so a file read within the last day of its week can be removed by Java and kept by node: which files are eligible near the 7-day mark differs, not only their order. With `noatime` Java removes a file a week after it was written, however often it is read. Node sets the time itself on every token read and re-upload, so a file is kept for a week after its last read on any mount. A file owned by another user cannot have its time set (`EPERM`): node then keeps the mount's own time, Java's behaviour, and says so in the log once. A repeated registration of a custom service is not a read: node reads the file with `O_NOATIME`, so it neither counts nor undoes a token read made meanwhile.
  - **Only the store's own files are removed** (`<token>.json`, `<token>.bin`, `*.tmp`). Other files count toward the size but stay; Java removes any file. This differs only in a folder that is not the store's alone.
  - **A writer's `.tmp` left for an hour is removed.** Java writes in place and has none; a half-written Java file is unreadable, where node never shows one.
  - **Ties in last-read time** are taken in name order; Java's heap leaves them unspecified.
  - **A file that cannot be removed** is noted in the log and passed over, and the pass goes on. In Java an `IOException` there (or a file removed between the listing and its attributes being read) leaves the checker's loop (`LruFolderContentChecker.java:126-128`), and the store is not bounded again until the service restarts.
  - **A missing store folder is the 503.** Java logs the failed write and answers an upload 200 with a token nothing holds (and a read 404). Node never makes the folder: one made inside a container would lose every upload at the next restart, and a missing mount is a fault to be seen.
  - **A write that fails is a 500** (a folder node may not write, a name held by a folder or a link). Java logs it and answers 200 with a token that no read will find; a 500 tells the user the upload was not kept.
  - **A link at a token's name is not followed**: an unknown token, where Java reads what it points at. Nothing but the store writes there, so it differs only in a folder someone else has changed.
  - **Other failures to open a token's file are a 500.** Java's `FileInputStream` makes every failure to open a `FileNotFoundException`, which is an unknown token (404). Node answers 404 for what Java's message names (not there, a folder, a link, a socket, no permission, a name too long) and a 500 for a failure of the system itself (`EIO`, too many open files), which a 404 would hide.
- **Where the store lives:** the folder is mounted into the content service from the deployment's settings (`.env`), like the diagram files. Its address is never in this repository.

**Alternatives considered:** reading Kryo from node (it would mean reproducing Kryo's wire format and Java class layouts, for a one-off need); keeping the Java store and asking the library service for every token read (it keeps Java on the request path for good, which spec FR-005's fallback allows only where parity cannot be reached).

## R6. Uploads

**What the Java service does (read in the source):**

- **`/upload/tuple/content`** reads the body as text; **`/tuple/form`** takes a multipart file, checks its type with a content sniffer and refuses what it does not accept (415); **`/tuple/url`** fetches an address. All three then go through `getUserDataContainer` (the MD5 token, then the stored copy or a parse).
- **The parsers** (interactor-core's `tuple` package, about 1,700 lines): `ParserFactory` decides the format from the content, as a two-column tuple (`TupleParser`), an extended many-column one (`ExtendedParser`) or PSI-MITAB (`PsimiTabParser`, through psimitab). Their warnings and errors are `MessageFormat` patterns (`Response.java`), for example "Line {0} does not have {1} column(s). {2} Column(s) found." and "Missing header. Using a default one.". `MessageFormat` writes numbers with grouping ("Line 1,234"), which the port must copy.
- **`/upload/psicquic/url`** only parses the address: `openConnection()` never connects, so nothing checks that it answers. Then it registers it (`ParserUtils.processCustomPsicquic`).
- **Fetching an address, in Java:** it turns certificate checking off for the whole Java process before fetching an `https` address (`doTrustToCertificates`), and it sets no timeout. It rewrites the address with its file name encoded, and fetches it twice, once to read and once for the type check. The size check uses the length the server declares, after the connection is open: too large is a **431** (`RequestEntityTooLargeException`), unreadable a **422**, an unaccepted type a **415**.

**Decision:**

- **Port the three parsers** and their messages, word for word, number grouping included. They are compared on a corpus of files: the site's own fixtures, every refusal and warning in `Response.java`, and the formats each parser accepts, uploaded to both services.
- **Fetching an address, in node** (an upload by address, and every read of a custom PSICQUIC token, old or new): certificates checked; a timeout (`UPLOAD_FETCH_TIMEOUT_MS`, default 15,000, for uploads; `PSICQUIC_TIMEOUT_MS` for a custom service); the size limit enforced while reading, not trusted from the header; only `http` and `https`; and no loopback, private or link-local address, checked at every redirect, and on the address the connection is actually made to, so that a name cannot resolve to a public address for the check and a private one for the fetch. Node fetches once, not twice. Each is a **declared difference** from Java. They are security fixes, and they are listed in the register with that reason. A refused address is the 422 Java gives an unreadable one.
- **Limits:** 50 MB for a form upload, as Java's multipart resolver allows (`setMaxUploadSize(52428800)`), and the same for content (Java sets none there; node's default body limit is 10 MB, so the upload routes set 50 MB, `UPLOAD_MAX_BYTES`). A per-client rate for uploads (default 10 a minute), where the client is nginx's `X-Real-IP`, never `X-Forwarded-For`, which a request can set. An upload is rare and a burst is a sign of misuse.

## R7. Routing, and switching the old service off

**What stands today (read in the configuration):**

- Every deployment's `/ContentService/` falls through to Tomcat (`routes-core.conf`, the `location /ContentService/` catch-all), and the locations above it send node's operations to node.
- **Release and production still send four of node's operations to Tomcat:** event SBML, SBGN and BioPAX (spec 015 T068), and the event PDF (spec 006 T100). `routes.spec.ts` lists them in `NOT_YET_ROUTED`. They wait for those servers to run the library service and pdf-export (spec 032).

**Decision:**

- **The nine operations** each get their own location, sent to node, in `routes-core.conf` (so beta, the release server and production alike) and in `proxy.conf.js`. `routes.spec.ts` then finds them in node's list like any other route.
- **The last step:** once every operation is node's on every deployment (the nine, T068, T100), the catch-all `/ContentService/` is sent to node too. Node answers what Java answers for a path it does not know (its 404 envelope). A new test fails if any location sends a `/ContentService` path to the old service.
- **Switching off:** after one release with nothing routed to it, the ContentService webapp is removed from the shared application server (spec 010 US4 for the server as a whole). `reactome/content-service` is archived, with a README naming each operation's home: node, the library service for any fallback part, or retired.
- **Spec 006 T101 and T102,** spec 010's operation homes and Story 2, and the register of declared differences are updated by the pull requests that move each family.

## R8. Parity on beta: the run (T015)

Run against beta's Java service, 29–30 Nov 2026, one pair at a time with a two-second pause, on the 20-pathway sample: 3 pathways first as a pilot (27 to 54 identifiers), then 17 more from spec 015's event sample (the reactions and black-box events among them), crossed with the 14 resources the registry listed as live. The ontology snapshot was retaken on 29 Nov and compared with the deployed one: the same terms, only the key order differed.

**What was compared:** 1,983 requests.

**How it departed from the method (R4):**

- **The pilot** asked Java twice for every request. **The other 17 pathways** asked Java a second time only when node and Java differed, to halve the load on Java and the third-party servers: an identical pair there was not also checked against Java's own pair.
- **25 pilot summaries** that Java took longer than the client's 300-second limit over were asked again hours later, once each, with no limit and no second Java request; all 25 were identical.
- **16 differences have Java's own pair agreeing with itself**, so T015's rule ("a difference counts only if Java's own pair does not show it") does not settle them; they are settled below by what they are: 6 orders of one bucket (as the 49 others, where Java's pair did disagree) and 10 InnateDB answers Java gave empty twice while node, asked at the same moment, had entities.

| Operation                                                                           |  Compared | Identical | Java's own order | A resource failing |
| ----------------------------------------------------------------------------------- | --------: | --------: | ---------------: | -----------------: |
| POST details                                                                        |       280 |       204 |               55 |                 21 |
| POST summary                                                                        |       126 |       126 |                  |                    |
| GET details                                                                         |       784 |       784 |                  |                    |
| GET summary                                                                         |       784 |       783 |                  |                  1 |
| Errors (unknown and inactive resource, empty body, unknown accession, no accession) |         9 |         9 |                  |                    |
| **All**                                                                             | **1,983** | **1,906** |           **55** |             **22** |

**Every answer that is not identical is explained, and none is the port's:**

- **Java's own order (55, POST details of 10 or more accessions).** Entities change places, and every interactor of every entity is the same. In 15 two entities swap; in the other 40 several buckets are reordered at once (up to 34 entities, buckets of up to 5). Every entity moves only within its own bucket of Java's map (JDK 11's HashMap, sized for the entities): node's and Java's bucket sequences agree position by position in all 55. That is where R1 says Java's own order depends on which fetch finishes first. Java's two answers disagreed with each other in 49 of the 55; in the other 6 they happened to agree, and the reordering is still within buckets. Node gives the order of submission, as R1 decided.
- **A resource failing (22, all InnateDB or InnateDB-All).** On a POST details, Java and node both leave out an accession whose fetch failed (R1). Every InnateDB and InnateDB-All POST details of 39 or more identifiers lost entities in Java's answers, often in both (Java's own two answers held 0 and 17, or 5 and 59, entities); in 10 of them Java answered with no entities twice while node, asked at the same moment, had 4 to 54. Node had more entities than Java in all but one. Every entity present in both answers is identical, and every one of the 224 single-accession requests to InnateDB was identical but one, a GET that failed at InnateDB for node and succeeded twice for Java, and was identical when asked again on 30 Nov. Why Java loses more is not settled: InnateDB refusing many fetches at once is the likeliest reading (node fetches at most four at a time from one server, research R3). If it is that, node's answer is the more complete one, and T026 adds it to the register of declared differences.
- **POST summary** was compared on 9 of the 20 pathways (126 pairs: the 3 pilot pathways and the 6 smallest events). Java took 2 to 60 minutes over each summary of more than ten identifiers (node: 1 to 15 s), and comparing the rest would have taken days of Java's time and the third-party servers'. Node computes a summary from the same fetched and scored interactions as the details, which were compared on all 20.

**Left unmatched: nothing.** No part needs the fallback (R4), so `deploy/java-library` gains nothing for PSICQUIC.

## R9. The interactors panel before and after the route moved (T031, SC-001)

**Method.** A scripted browser (Playwright's Chromium) opened each pathway in the Pathway Browser on beta, opened the interactors panel, and timed how long after that every resource's count showed: IntAct and the thirteen PSICQUIC resources. Each pathway was visited twice, each visit in a fresh browser (so nothing came from the browser's own cache), 30 seconds apart. "Before" was taken on 30 Nov 2026 with the four PSICQUIC operations answered by Java; "after" the same day, once T016 (#1140) had moved them to node on beta. Node had not been asked for these pathways through the panel before the "after" run, so its first visit fetched from the third-party services. Every request answered 200 in both runs.

| Pathway       | Before, first visit | Before, second visit | After, first visit | After, second visit |
| ------------- | ------------------: | -------------------: | -----------------: | ------------------: |
| R-HSA-112409  |               9.6 s |                8.5 s |              5.8 s |              0.07 s |
| R-HSA-9839373 |               9.0 s |                9.3 s |              5.3 s |              0.05 s |
| R-HSA-109606  |              12.9 s |               11.8 s |             10.1 s |              0.09 s |

- **Same counts.** Every resource showed the same count before and after, on all three pathways.
- **Second visit:** every count showed within 0.1 s, from node's cache. Before, a second visit took as long as the first, because Java keeps nothing between requests. **SC-001 is met on beta** (within 1 second for resources asked in the last day); the release server and production follow with T016a, and T033 records every criterion.
- **First visit:** each PSICQUIC request took 5.4 to 12.9 s with Java (5.1 to 12.9 s counting its second visits, which Java answers the same way) and 1.1 to 10.1 s with node. Node waits on the same third-party servers, so the slowest one sets the time. It is quicker on the whole, most likely because it makes no ontology calls per request (R1's snapshot), reads the registry every five minutes rather than per request, and fetches four at a time from each server (R3) where Java's POST details uses one thread for fewer than ten accessions and two otherwise (research-psicquic.md). Where exactly Java spends its time was not measured.
- IntAct, answered by node before and after, took 0.3 s or less throughout.

## R10. Beta's token store converted (T018)

**Method.** On 30 Nov 2026, beta's store was copied (names and sizes checked equal to the original's) and T017's `convert-tokens` was run on the copy from the library service's image built from main, with no network, as quickstart §2 says. Nothing was written to the store Java uses. To see what Java makes of the same files, each one was then read by the deployed service's own classes (`TupleManager.readToken`, its `WEB-INF` classes and libraries, on JDK 11), offline, and each token the converter refused was asked of beta's Java service, one every two seconds.

| Read | Converted | Failed | Largest file |
| ---: | --------: | -----: | -----------: |
|  336 |        80 |    256 | 12,787 bytes |

- **Every failure is a token Java cannot answer either.** Each of the 256 fails in the converter with Kryo's `KryoException`, and beta's Java service answered each of the 256 with a 500. 244 do not read in Java's own classes at all: a reference Kryo cannot resolve (109), a class name it cannot find (104), an unregistered class id (31). They are files whose bytes no longer match the classes as deployed.
- **The other 12** read in Java without an error, but into a broken object: Kryo's unsafe field access sets a radix tree's `root` field to the tree's lock, without checking the field's type, and the first use of the tree fails (`IncompatibleClassChangeError`, answered as a 500). The converter, on JDK 17, sets fields with the type checked, and refuses them. Read through the converter's classes on JDK 11 instead, they crashed the JVM.
- **The 80 converted** are exactly the tokens Java's own classes read into a usable object.
- **For parity and routing:** node answers an unknown token for each of the 256 (no `.json`), where Java answers a 500 with an exception that differs by file. T024 compares the 80; T026 adds the row to the register of declared differences (a token that cannot be read: Java's 500, node's 404).

## R11. Parity on beta: tokens and uploads (T024, SC-004, SC-005)

**Method.** On 1 Dec 2026, two node services were started from main on spare loopback ports, beside beta's own (whose settings were not touched), each on its own scratch copy of the 80 tokens T018 converted (R10), with no PSICQUIC cache. Each request went to beta's Java service and then to node, one at a time, at least half a second apart, with Java's own `Host`, so an error's `url` is the same. Status, `Content-Type` and the body's SHA-256 were compared; bodies were looked at only where they differed.

**Tokens.** Every one of the 80, asked over the identifiers its pairs name (every key of `byIdentifier` and every partner) plus three it does not hold; a registration, which holds none, over the same three (one a real UniProt accession, so its service answers interactions).

| Token                     |  Asked | Identical | Differ |
| ------------------------- | -----: | --------: | -----: |
| Upload (stored pairs)     |     31 |        31 |        |
| Custom PSICQUIC: answered |     14 |        14 |        |
| Custom PSICQUIC: failing  |     35 |        20 |     15 |
| **All**                   | **80** |    **65** | **15** |

- **The 20 identical failures** are Java's own 500s, the service at the registered address answering an error (an address with an accession already in it, among them), and node's are the same bytes.
- **12 differ by a timeout:** one registered service no longer answers at all (its connection is never accepted). Java waits for the system's connection timeout, about 134 s, and answers `java.net.ConnectException: Connection timed out`; node stops at `PSICQUIC_TIMEOUT_MS` (30 s) with `timed out`. The same 500 envelope; the declared difference of a failure only node has (T022), with its fixed reason.
- **3 differ by address:** three registrations name a loopback address (no longer listening). Java tries it (`Connection refused`); node refuses it, `not a public address`, as declared (R6). Asked of a node whose address fetch allows 127.0.0.1 (below), all three are identical to Java's, `Connection refused` included.
- Java was asked each of the 15 a second time, and gave the same answer both times.

**Uploads.** Every file of T019's corpus (55), and one with non-ASCII content under a non-ASCII name, sent as content, as a form and by address, each under its own test-like name per way (so on this first run each was parsed, not found stored), with what is particular to each way; the registration; then each upload just stored read back by token from both.

| Way                       | Sent | Identical | What it adds to the corpus                                                                                                    |
| ------------------------- | ---: | --------: | ----------------------------------------------------------------------------------------------------------------------------- |
| `tuple/content`           |   56 |        56 |                                                                                                                               |
| `tuple/form`              |   62 |        62 | a file name in raw UTF-8; an RFC 5987 `filename*`, alone and beside `filename`; an image (the 415); no `file` part; no `name` |
| `tuple/url`               |   61 |        61 | an address not found (422); a redirect; a declared length past 50 MB (431); a space in the file name; no address at all (422) |
| `psicquic/url`            |    3 |         3 | a registration, the same again, a malformed address                                                                           |
| `token/{token}` read back |   28 |        28 | each accepted content upload, over the identifiers it names and one it does not                                               |

Java answered 200 to 88 uploads and to the registration (twice), a 400 to 61 (60 the parser's, one with no `name`), a 500 to 26, and the 415, the 431 and three 422s.

- **Found and fixed: `filename*`.** A form part with only an RFC 5987 `filename*` was a file to node and no file to Java (the 500 "Required request part 'file' is not present"); one with both was named by `filename*` in node and by `filename` in Java. commons-fileupload keeps `filename*` under its own name and asks only for `filename`; undici's form parser takes `filename*` first. Node now renames any `filename*` parameter in a part's Content-Disposition before the form is read (`withoutExtendedFileNames`, shown failing first, in any case): only a parameter's name at the top level, never within a quoted value (as commons-fileupload's ParameterParser reads quotes and escapes) or the part's content, the parts walked as commons-fileupload walks them (a delimiter only at a line's start, a part's headers within their 10,240 bytes), in time linear in the body (a 50 MB body of delimiters in under 0.1 s; a first version was quadratic, 3.7 s for 1 MB). The 62 forms were then sent again to the fixed node: Java answered the 30 accepted ones from the copies the first run had stored, and node from its scratch store's copies of the same run, but for the two tokens it had stored with the wrong file name, which were removed first so that node parsed them afresh; the refusals were parsed again by both. All 62 are identical. After the review's rework of the walk, they were sent once more, node's store empty, so that node parsed every form: all 62 identical. A file name in raw UTF-8 was identical from the start (T023 left it open): Java reads the part's headers as UTF-8, as node does.
- **The MD5's charset is UTF-8.** The non-ASCII upload's token from Java is the MD5 of its name and content in UTF-8, as content, as a form and by address (in ISO-8859-1 it would differ); node's is the same. Beta's Java service runs with a UTF-8 default charset; the other servers are T025's.
- **How the address path was compared.** Node refuses a loopback address by design, and the files were served from a scratch folder by a temporary server on 127.0.0.1, which Java fetches. The node that took the uploads was started with a test-only module hook, kept outside the repository, that passes the address fetch's own `testOnly.loopback` (user-address-fetch: 127.0.0.1 itself allowed, no other refused address); everything else is node's own fetch (its redirects, size, deadline and answers) and the endpoint unchanged. So the 61 compare the whole path but the address check. The check was then made against node alone, without the hook: an upload from 127.0.0.1 or a private address (10.0.0.1) is the 422 at once, and from a server that never answers (loopback allowed) the 422 after `UPLOAD_FETCH_TIMEOUT_MS`, 15.0 s.

**Left unmatched: nothing** but the declared differences above. Java's store gained 89 test tokens from this run.
