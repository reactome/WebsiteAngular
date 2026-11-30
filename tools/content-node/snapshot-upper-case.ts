/**
 * Write upper-case-jdk11.json: String.toUpperCase as the content service's
 * JDK 11 has it, for every code point it changes -- what interactor-core's
 * Interactor does to a custom interactor's alias, and the PSICQUIC clients to
 * theirs (java-upper-case.ts, javaUpperCase).
 *
 *   JAVA=<a JDK 11 java> node tools/content-node/snapshot-upper-case.ts
 *
 * The probe is the Java below, run on JDK 11 itself (it refuses another): each
 * code point as a string, upper-cased in the English locale (the service's;
 * a Turkish or Lithuanian one would differ), written where it changes. JDK 11
 * has Unicode 10; JavaScript's own upper case is its ICU's (Unicode 17 in Node
 * 24) and differs on 184 code points -- Georgian's Mkhedruli letters, which
 * had no capitals until Unicode 11, among them.
 *
 * WHEN TO RUN IT: when the content service's JVM changes version.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'upper-case-jdk11.json');
const JAVA = process.env['JAVA'];
if (!JAVA) {
  console.error('JAVA: a JDK 11 java, the content service runs on JDK 11');
  process.exit(2);
}

const dir = mkdtempSync(path.join(tmpdir(), 'upper-case-'));
try {
  const source = path.join(dir, 'UpperCase.java');
  writeFileSync(
    source,
    `import java.util.Locale;
     public class UpperCase { public static void main(String[] a) {
       if (Runtime.version().feature() != 11) throw new IllegalStateException("not JDK 11: " + Runtime.version());
       StringBuilder b = new StringBuilder();
       for (int c = 0; c <= Character.MAX_CODE_POINT; c++) {
         if (c >= Character.MIN_SURROGATE && c <= Character.MAX_SURROGATE) continue;
         String s = new String(Character.toChars(c));
         String u = s.toUpperCase(Locale.ENGLISH);
         if (u.equals(s)) continue;
         b.append(Integer.toHexString(c));
         for (int i = 0; i < u.length(); i++) b.append(' ').append(Integer.toHexString(u.charAt(i)));
         b.append('\\n');
       }
       System.out.print(b); } }`
  );
  // A single source file runs without compiling first (JDK 11+).
  const lines = execFileSync(JAVA, [source], { encoding: 'utf8', maxBuffer: 1 << 24 })
    .trim()
    .split('\n');
  const upper: Record<string, string> = {};
  for (const line of lines) {
    const [point, ...units] = line.split(' ').map((hex) => parseInt(hex, 16));
    if (
      point === undefined ||
      Number.isNaN(point) ||
      units.length === 0 ||
      units.some(Number.isNaN)
    )
      throw new Error(`expected a code point and its upper case, got ${JSON.stringify(line)}`);
    upper[String.fromCodePoint(point)] = String.fromCharCode(...units);
  }
  writeFileSync(OUT, `${JSON.stringify({ java: 11, locale: 'en', upper })}\n`);
  console.log(`${OUT}: ${Object.keys(upper).length} code points`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
