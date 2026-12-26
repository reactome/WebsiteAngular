/**
 * The service's source of the analysis data file (spec 040 T027, research
 * R6): the file read a chunk at a time, each chunk given to a SHA-256 hash
 * and then copied into one SharedArrayBuffer, which the workers share. The
 * digest covers every byte after the header (contracts/data-file.md) and is
 * taken before the bytes reach shared memory, since Web Crypto refuses a view
 * on a SharedArrayBuffer; node:crypto is used, as here, in Node.
 *
 * What it hands over is checked by the core (`readData`, core/data.ts).
 */
import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { bodyStart } from './core/data.ts';
import type { DataSource } from './core/source.ts';

/** Bytes read at a time. */
const CHUNK = 8 << 20;

/** The file, hashed while read, in one SharedArrayBuffer. */
export async function readDataFile(file: string): Promise<DataSource> {
  const handle = await open(file, 'r');
  try {
    const { size } = await handle.stat();
    const prefix = Buffer.alloc(16);
    await handle.read(prefix, 0, Math.min(16, size), 0);
    // Refused here if the file is not a data file at all, as the core would refuse it.
    const start = bodyStart(size < 16 ? prefix.subarray(0, size) : prefix);
    const bytes = new Uint8Array(new SharedArrayBuffer(size));
    const hash = createHash('sha256');
    const chunk = Buffer.allocUnsafe(Math.min(CHUNK, size));
    for (let at = 0; at < size;) {
      const { bytesRead } = await handle.read(chunk, 0, Math.min(chunk.length, size - at), at);
      if (bytesRead === 0) throw new Error(`${file} ended at ${at} bytes of ${size}`);
      const read = chunk.subarray(0, bytesRead);
      if (at + bytesRead > start) hash.update(read.subarray(Math.max(0, start - at)));
      bytes.set(read, at);
      at += bytesRead;
    }
    return { bytes, sha256: hash.digest('hex') };
  } finally {
    await handle.close();
  }
}
