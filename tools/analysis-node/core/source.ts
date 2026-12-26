/**
 * What hands the analysis core its data file (spec 040 T027, research R6):
 * the file's bytes and their SHA-256. The core never reads a file or the
 * network itself, so that it runs in a browser as in Node (FR-029). The
 * service's source is `data-file.ts`; a browser's would fetch the file and
 * digest its own ArrayBuffer with Web Crypto before copying it.
 */

/** The data file, as a source hands it over. */
export interface DataSource {
  /**
   * The whole file, magic to the last section. In the service it lies on one
   * SharedArrayBuffer, which the workers share; it starts on an 8-byte
   * boundary of its buffer, so that every section can be viewed in place.
   */
  readonly bytes: Uint8Array;
  /**
   * The SHA-256 of every byte after the header (contracts/data-file.md), in
   * lower-case hex. The source takes it while it reads the bytes, before they
   * reach shared memory: Web Crypto refuses a view on a SharedArrayBuffer.
   * `bodyStart` (data.ts) says where those bytes start.
   */
  readonly sha256: string;
}
