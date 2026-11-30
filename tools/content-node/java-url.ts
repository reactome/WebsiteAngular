/**
 * An address as the Java ContentService reads it when it is given one for
 * a custom interactor upload or a custom PSICQUIC service (spec 033 T023):
 * JDK 11's java.net.URL, as far as CustomInteractorManager asks it -- whether
 * it takes the address at all, and its file (path and query) -- with
 * commons-io's FilenameUtils.getName and URLDecoder.decode, which make the
 * upload's file name and the address Java then fetches.
 *
 * Written from JDK 11's behaviour, checked against it on the cases in
 * fixtures/java-urls.json (fixtures/UrlProbe.java). Its protocols are JDK
 * 11's own (http, https, ftp, file, jar, mailto, jrt); one the servlet
 * container adds to the JVM is unknown here (declared).
 */

/** An IllegalArgumentException Java throws here: its message is the 500's (GlobalExceptionHandler). */
export class JavaIllegalArgument extends Error {}

/** What java.net.URL makes of an address; null where it throws MalformedURLException. */
export interface JavaUrl {
  protocol: string;
  /** getPath. */
  path: string;
  /** getFile: the path, and `?` and the query when there is one. */
  file: string;
  /** getUserInfo and getHost: null where the authority has none (or two `@`). */
  userInfo: string | null;
  host: string | null;
  /** Whether toExternalForm holds a line feed. */
  lineFeed: boolean;
}

const PROTOCOLS = new Set(['http', 'https', 'ftp', 'file', 'jar', 'mailto', 'jrt']);

/** Character.isLetter / isLetterOrDigit, as far as one UTF-16 unit goes. */
const isLetter = (c: string) => /^\p{L}$/u.test(c);
const isLetterOrDigit = (c: string) => /^[\p{L}\p{Nd}]$/u.test(c);

/** Character.digit(c, 10) for one UTF-16 unit: a decimal digit's value in any script, else -1 (a surrogate alone is no digit). */
function digit(c: string): number {
  if (!/^\p{Nd}$/u.test(c)) return -1;
  // Decimal digits come in runs from zero to nine: the value is the place in its run.
  let start = c.charCodeAt(0);
  while (start > 0 && /^\p{Nd}$/u.test(String.fromCharCode(start - 1))) start -= 1;
  return (c.charCodeAt(0) - start) % 10;
}

/** Integer.parseInt(s, begin, end, 10): null where it throws NumberFormatException. */
function parseInt10(s: string, begin: number, end: number): number | null {
  if (begin >= end) return null;
  let i = begin;
  let negative = false;
  let limit = -2147483647;
  const first = s[i] ?? '';
  if (first < '0') {
    if (first === '-') {
      negative = true;
      limit = -2147483648;
    } else if (first !== '+') return null;
    i += 1;
    if (i === end) return null;
  }
  const multmin = Math.trunc(limit / 10);
  let result = 0;
  for (; i < end; i += 1) {
    const value = digit(s[i] ?? '');
    if (value < 0 || result < multmin) return null;
    result *= 10;
    if (result < limit + value) return null;
    result -= value;
  }
  return negative ? result : -result;
}

/** IPAddressUtil.isIPv6LiteralAddress, as far as an address in brackets goes. */
function isIpv6Literal(text: string): boolean {
  const zone = text.indexOf('%');
  const address = zone === -1 ? text : text.slice(0, zone);
  if (zone !== -1 && zone === text.length - 1) return false;
  // Two colons at most in a row, hexadecimal groups of up to four, an IPv4 tail allowed.
  return URL.canParse(`http://[${address}]/`) && /^[0-9A-Fa-f:.]+$/.test(address);
}

/** URLStreamHandler.parseURL for a URL with no context: its path and query, or null. */
function parseHierarchical(spec: string, from: number, to: number) {
  let start = from;
  let limit = to;
  let text = spec;
  let query: string | null = null;
  if (start < limit) {
    // Java looks for the query from the start of the whole address.
    const queryStart = text.indexOf('?');
    if (queryStart !== -1 && queryStart < limit) {
      query = text.slice(queryStart + 1, limit);
      if (limit > queryStart) limit = queryStart;
      text = text.slice(0, queryStart);
    }
  }
  let path: string | null = null;
  let authority: string | null = null;
  let host: string | null = null;
  let userInfo: string | null = null;
  const unc = start <= limit - 4 && text.startsWith('////', start);
  if (!unc && start <= limit - 2 && text.startsWith('//', start)) {
    start += 2;
    let i = text.indexOf('/', start);
    if (i < 0 || i > limit) {
      i = text.indexOf('?', start);
      if (i < 0 || i > limit) i = limit;
    }
    authority = text.slice(start, i);
    host = authority;
    const at = authority.indexOf('@');
    if (at !== -1) {
      const one = at === authority.lastIndexOf('@');
      userInfo = one ? authority.slice(0, at) : null;
      host = one ? authority.slice(at + 1) : null;
    }
    let port = -1;
    if (host !== null) {
      if (host.startsWith('[')) {
        const close = host.indexOf(']');
        if (close <= 2) return null;
        if (!isIpv6Literal(host.slice(1, close))) return null;
        if (host.length > close + 1) {
          if (host[close + 1] !== ':') return null;
          if (host.length > close + 2) {
            const parsed = parseInt10(host, close + 2, host.length);
            if (parsed === null) return null;
            port = parsed;
          }
        }
      } else {
        const colon = host.indexOf(':');
        if (colon >= 0) {
          if (host.length > colon + 1) {
            const parsed = parseInt10(host, colon + 1, host.length);
            if (parsed === null) return null;
            port = parsed;
          }
          host = host.slice(0, colon);
        }
        // JDK 11's own check of a host: no control character.
        if (hasControl(host)) return null;
      }
    }
    if (port < -1) return null;
    start = i;
    if (authority.length > 0) path = '';
  }
  if (start < limit) {
    if (text[start] === '/') path = text.slice(start, limit);
    else path = (authority !== null ? '/' : '') + text.slice(start, limit);
  }
  return { path: path ?? '', query, host, userInfo };
}

/** Whether the text holds a control character, as JDK 11 refuses one in a host or user-info. */
const hasControl = (text: string) =>
  [...text].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);

/** java.net.URL(spec), with no context: what CustomInteractorManager reads of it, or null. */
export function javaUrl(original: string): JavaUrl | null {
  let limit = original.length;
  while (limit > 0 && original.charCodeAt(limit - 1) <= 0x20) limit -= 1;
  let start = 0;
  while (start < limit && original.charCodeAt(start) <= 0x20) start += 1;
  if (original.slice(start, start + 4).toLowerCase() === 'url:') start += 4;
  let protocol: string | null = null;
  if (original[start] !== '#') {
    for (let i = start; i < limit && original[i] !== '/'; i += 1) {
      if (original[i] !== ':') continue;
      const name = original.slice(start, i).toLowerCase();
      const valid =
        name.length > 0 &&
        isLetter(name[0] ?? '') &&
        [...name.slice(1)].every((c) => isLetterOrDigit(c) || '.+-'.includes(c));
      if (valid) {
        protocol = name;
        start = i + 1;
      }
      break;
    }
  }
  if (protocol === null || !PROTOCOLS.has(protocol)) return null;
  const hash = original.indexOf('#', start);
  if (hash >= 0) limit = hash;
  if (protocol === 'mailto') {
    const file = start < limit ? original.slice(start, limit) : '';
    if (/^\s*$/.test(file)) return null;
    return { protocol, path: file, file, userInfo: null, host: null, lineFeed: false };
  }
  if (protocol === 'jar') {
    // Only an address that begins with `jar:` itself, its inner address before
    // the last `!/` one Java takes.
    if (original.slice(0, 4).toLowerCase() !== 'jar:') return null;
    const spec = original.slice(start, limit);
    let bang = spec.length;
    let slash = -1;
    while ((bang = spec.lastIndexOf('!', bang)) !== -1) {
      if (bang !== spec.length - 1 && spec[bang + 1] === '/') {
        slash = bang + 1;
        break;
      }
      bang -= 1;
    }
    // A jar address inside another is refused too: "Nested JAR URLs are not supported".
    const inner = slash === -1 ? null : javaUrl(spec.slice(0, slash - 1));
    if (inner === null || inner.protocol === 'jar') return null;
    return { protocol, path: spec, file: spec, userInfo: null, host: null, lineFeed: false };
  }
  const parsed = parseHierarchical(original, start, limit);
  if (!parsed) return null;
  return {
    protocol,
    path: parsed.path,
    file: parsed.query === null ? parsed.path : `${parsed.path}?${parsed.query}`,
    userInfo: parsed.userInfo,
    host: parsed.host,
    lineFeed: original.slice(start, to(original)).includes('\n'),
  };
}

/** Where the address ends once the URL constructor has trimmed it (its reference included). */
function to(original: string): number {
  let limit = original.length;
  while (limit > 0 && original.charCodeAt(limit - 1) <= 0x20) limit -= 1;
  return limit;
}

/** What IPAddressUtil.checkAuthority says of a character it refuses in a host or user-info. */
function refusedCharacter(text: string | null): string | null {
  for (const c of text ?? '') {
    const code = c.charCodeAt(0);
    if (code === 0x0a) return 'LF';
    if (code === 0x0d) return 'CR';
    if (code < 0x20 || code === 0x7f) return `control char (code=${String(code)})`;
    if (c === '\\' || c === '[' || c === ']') return `'${c}'`;
  }
  return null;
}

/**
 * What openConnection() refuses in an address java.net.URL took, JDK 11's
 * check of its authority (IPAddressUtil.checkAuthority): a control
 * character, `\`, `[` or `]` in its user-info or its host, as the message
 * it gives; for http and https, a line feed anywhere in it too
 * ("Illegal character in URL"). Null where it is taken.
 */
export function connectionRefusal(url: JavaUrl): string | null {
  const http = url.protocol === 'http' || url.protocol === 'https';
  if (http && url.lineFeed) return 'Illegal character in URL';
  const user = refusedCharacter(url.userInfo);
  if (user) return `Illegal character found in user-info: ${user}`;
  const host = url.host?.startsWith('[') ? null : refusedCharacter(url.host);
  if (host) return `Illegal character found in host: ${host}`;
  return null;
}

/** An exception Java throws opening a connection, a 500: its class and message (none for null). */
export interface ConnectionFailure {
  exception: 'java.lang.IllegalArgumentException' | 'java.lang.IndexOutOfBoundsException';
  illegal: string | null;
}

const illegalArgument = (message: string | null): ConnectionFailure => ({
  exception: 'java.lang.IllegalArgumentException',
  illegal: message,
});

/**
 * sun.net.www.ParseUtil.decode, which JDK 11's file handler runs on a local
 * file's path and its ftp connection on the user and password: each run of
 * `%XX` read by Integer.parseInt(s, i + 1, i + 3, 16) -- past the end, its
 * IndexOutOfBoundsException; not hexadecimal, an IllegalArgumentException
 * with no message -- then decoded as strict UTF-8, or "Error decoding
 * percent encoded characters". Null where it decodes.
 */
function parseUtilDecodeFailure(text: string): ConnectionFailure | null {
  let i = text.indexOf('%');
  while (i >= 0 && i < text.length) {
    const bytes: number[] = [];
    for (;;) {
      if (i + 3 > text.length)
        return { exception: 'java.lang.IndexOutOfBoundsException', illegal: null };
      const value = parseHex(text.slice(i + 1, i + 3));
      if (value === null) return illegalArgument(null);
      bytes.push(value & 0xff);
      i += 3;
      if (text[i] !== '%') break;
    }
    try {
      new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Uint8Array.from(bytes));
    } catch {
      return illegalArgument('Error decoding percent encoded characters');
    }
    i = text.indexOf('%', i);
  }
  return null;
}

/** The hosts JDK 11's file handler opens as a local file; any other is fetched by ftp. */
const isLocalFile = (url: JavaUrl) =>
  url.protocol === 'file' && ['', '~', 'localhost'].includes((url.host ?? '').toLowerCase());

/**
 * What a custom PSICQUIC registration makes of the address: new URL, then,
 * unless its protocol is https, openConnection(). `taken`; `unprocessable`
 * where Java throws an IOException (a malformed address, a jrt one without
 * a path from `/`, an http one openConnection refuses), its 422; or the
 * exception Java's 500 answers with its message: the IllegalArgumentException
 * that ftp and file connections throw for an authority they refuse, and
 * ParseUtil.decode's, for a local file's path or an ftp address's user and
 * password it cannot decode (parseUtilDecodeFailure).
 */
export function registration(address: string): 'taken' | 'unprocessable' | ConnectionFailure {
  const url = javaUrl(address);
  if (!url) return 'unprocessable';
  // An https address is never opened: Java turns its certificate checks off instead.
  if (url.protocol === 'https') return 'taken';
  return opened(url);
}

/** URL.openConnection(), short of connecting: as registration has it. */
function opened(url: JavaUrl): 'taken' | 'unprocessable' | ConnectionFailure {
  if (url.protocol === 'jrt') return url.path.startsWith('/') ? 'taken' : 'unprocessable';
  if (url.protocol === 'jar') {
    // JarURLConnection decodes the entry after the first `!/`, then opens the address before it.
    const separator = url.file.indexOf('!/');
    const failure = parseUtilDecodeFailure(url.file.slice(separator + 2));
    if (failure) return failure;
    const inner = javaUrl(url.file.slice(0, separator));
    return inner ? opened(inner) : 'unprocessable';
  }
  // A local file's path is decoded before anything else is looked at.
  if (isLocalFile(url)) {
    const failure = parseUtilDecodeFailure(url.path);
    if (failure) return failure;
  }
  const http = url.protocol === 'http' || url.protocol === 'https';
  const refused = http || ['ftp', 'file'].includes(url.protocol) ? connectionRefusal(url) : null;
  if (refused !== null) return http ? 'unprocessable' : illegalArgument(refused);
  // FtpURLConnection decodes the user and the password, either side of the first `:`.
  if (url.protocol === 'ftp' && url.userInfo !== null) {
    const colon = url.userInfo.indexOf(':');
    const parts =
      colon < 0 ? [url.userInfo] : [url.userInfo.slice(0, colon), url.userInfo.slice(colon + 1)];
    for (const part of parts) {
      const failure = parseUtilDecodeFailure(part);
      if (failure) return failure;
    }
  }
  return 'taken';
}

/** commons-io 2.15's message for a file name holding NUL. */
const NUL_IN_NAME =
  'Null character present in file/path name. There are no known legitimate use cases for such data, but several injection attacks may use it';

/**
 * CustomInteractorManager.getFileNameFromURL: the part of the address's
 * file after its last `/` or `\`; "" for an address Java does not take.
 * Throws a JavaIllegalArgument where FilenameUtils does (a NUL in the file).
 */
export function fileNameOf(address: string): string {
  if (address === '') return '';
  const url = javaUrl(address);
  if (!url) return '';
  if (url.file.includes('\u0000')) throw new JavaIllegalArgument(NUL_IN_NAME);
  return url.file.slice(Math.max(url.file.lastIndexOf('/'), url.file.lastIndexOf('\\')) + 1);
}

/**
 * URLDecoder.decode(text, "UTF-8") on JDK 11: `+` a space, each run of
 * `%XX` read as UTF-8 bytes. Throws a JavaIllegalArgument with Java's message for
 * an escape it cannot read.
 */
export function javaUrlDecode(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i] ?? '';
    if (c === '+') {
      out += ' ';
      i += 1;
    } else if (c === '%') {
      const bytes: number[] = [];
      while (i + 2 < text.length && text[i] === '%') {
        const pair = text.slice(i + 1, i + 3);
        const value = parseHex(pair);
        if (value === null)
          throw new JavaIllegalArgument(
            `URLDecoder: Illegal hex characters in escape (%) pattern - Error at index ${String(hexErrorIndex(pair))} in: "${pair}"`
          );
        if (value < 0)
          throw new JavaIllegalArgument(
            'URLDecoder: Illegal hex characters in escape (%) pattern - negative value'
          );
        bytes.push(value);
        i += 3;
      }
      if (i < text.length && text[i] === '%')
        throw new JavaIllegalArgument('URLDecoder: Incomplete trailing escape (%) pattern');
      out += Buffer.from(bytes).toString('utf8');
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

/**
 * Integer.parseInt(pair, 16), a sign allowed, as URLDecoder reads an escape;
 * null where it throws. Java reads it a UTF-16 unit at a time
 * (Character.digit(char)), so a digit beyond the BMP (U+1D7CE) is two units
 * neither of which is a digit: never read by code point.
 */
function parseHex(pair: string): number | null {
  const sign = pair[0] === '-' || pair[0] === '+';
  const units = (sign ? pair.slice(1) : pair).split('');
  if (units.length === 0 || !units.every((c) => hexDigit(c) >= 0)) return null;
  const value = units.reduce((sum, c) => sum * 16 + hexDigit(c), 0);
  return pair[0] === '-' ? -value : value;
}

/** Character.digit(c, 16). */
function hexDigit(c: string): number {
  const decimal = digit(c);
  if (decimal >= 0) return decimal;
  const lower = c.toLowerCase();
  if (lower >= 'a' && lower <= 'f' && lower.length === 1) return lower.charCodeAt(0) - 87;
  // The fullwidth Latin letters are hexadecimal digits to Java too.
  const code = c.charCodeAt(0);
  if (code >= 0xff21 && code <= 0xff26) return code - 0xff21 + 10;
  if (code >= 0xff41 && code <= 0xff46) return code - 0xff41 + 10;
  return -1;
}

/** Where Integer.parseInt fails in a two-character escape: NumberFormatException's index. */
function hexErrorIndex(pair: string): number {
  const first = pair[0] ?? '';
  return first !== '-' && first !== '+' && hexDigit(first) < 0 ? 0 : 1;
}

/**
 * The address getUserDataContainerFromURL fetches: when URLDecoder finds the
 * file name not already encoded, each place the name occurs in the address
 * replaced by its URLEncoder form, a space as %20. Throws URLDecoder's
 * JavaIllegalArgument.
 */
export function addressToFetch(
  address: string,
  fileName: string,
  encode: (text: string) => string
): string {
  if (javaUrlDecode(fileName) !== fileName) return address;
  return address.replaceAll(fileName, encode(fileName).replaceAll('+', '%20'));
}
