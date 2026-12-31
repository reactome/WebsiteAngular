/**
 * Write java-compat's tika-magic.json: the magics Apache Tika's MimeTypes tries, in its
 * order, as tika-core 2.0.0 holds them once it has read its own
 * tika-mimetypes.xml -- what the content service's uploads sniff a file's
 * type with (java-compat's tika-sniff.ts, spec 033 T023), as the Java ContentService's
 * CustomInteractorManager does.
 *
 *   JAVA=<a JDK 11 java> JAVAC=<javac> LIB=<the service's WEB-INF/lib> \
 *     node tools/content-node/snapshot-tika-magic.ts
 *
 * The probe is fixtures/TikaProbe.java (`dump`), run on JDK 11 with the
 * deployed service's libraries, so the patterns are Tika's own after its
 * decoding of the XML (escapes, byte orders, masks) and in the order its
 * comparator sorts them.
 *
 * WHEN TO RUN IT: never, while the Java service's sniffing is what is
 * matched; the file is the deployed tika-core's, which does not change.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, '../java-compat/tika-magic.json');
const { JAVA, JAVAC, LIB } = process.env;
if (!JAVA || !JAVAC || !LIB) {
  console.error('JAVA (a JDK 11 java), JAVAC and LIB (the service WEB-INF/lib) are needed');
  process.exit(2);
}

const dir = mkdtempSync(path.join(tmpdir(), 'tika-magic-'));
try {
  const classpath = `${path.join(LIB, '*')}${path.delimiter}${dir}`;
  execFileSync(JAVAC, [
    '--release',
    '11',
    '-cp',
    classpath,
    '-d',
    dir,
    path.join(HERE, 'fixtures/TikaProbe.java'),
  ]);
  const dump = execFileSync(JAVA, ['-cp', classpath, 'TikaProbe', 'dump'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 1 << 26,
  });
  const read: unknown = JSON.parse(dump);
  const magics =
    typeof read === 'object' && read !== null && 'magics' in read && Array.isArray(read.magics)
      ? read.magics
      : null;
  if (!magics) throw new Error('the probe wrote no magics');
  writeFileSync(OUT, `${JSON.stringify({ tika: '2.0.0', magics })}\n`);
  console.log(`${OUT}: ${String(magics.length)} magics`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
