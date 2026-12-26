// @vitest-environment node
import { createHash } from 'node:crypto';
import type * as FsPromises from 'node:fs/promises';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { DataFileError, readData } from './core/data.ts';
import { readDataFile } from './data-file.ts';

/**
 * The service's source of the data file (spec 040 T027): the exporter's
 * fixture (deploy/analysis-export, FlatTest) read into one SharedArrayBuffer,
 * its sections' digest taken on the way.
 */
// A file made to shrink once its size has been taken, as another process
// truncating it would: open() as Node's, its handle's stat() then truncating
// the file named in `shrink`.
const shrink = vi.hoisted(() => ({ file: '', to: 0 }));
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof FsPromises>();
  const { truncateSync: truncate } = await import('node:fs');
  return {
    ...real,
    open: async (...args: Parameters<typeof real.open>) => {
      const handle = await real.open(...args);
      const stat = handle.stat.bind(handle);
      return Object.assign(handle, {
        stat: async () => {
          const stats = await stat();
          if (args[0] === shrink.file) truncate(shrink.file, shrink.to);
          return stats;
        },
      });
    },
  };
});

const FIXTURE = join(__dirname, '../../deploy/analysis-export/src/test/resources/fixture.flat');
const dir = mkdtempSync(join(tmpdir(), 'analysis-data-file-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('readDataFile', () => {
  const file = new Uint8Array(readFileSync(FIXTURE));
  const body = file.subarray(16 + new DataView(file.buffer).getUint32(12, true));

  it('hands over the whole file on a SharedArrayBuffer, with its sections’ digest', async () => {
    const source = await readDataFile(FIXTURE);
    expect(source.bytes.buffer).toBeInstanceOf(SharedArrayBuffer);
    expect(source.bytes.byteOffset).toBe(0);
    expect(Buffer.from(source.bytes).equals(file)).toBe(true);
    expect(source.sha256).toBe(createHash('sha256').update(body).digest('hex'));
    expect(readData(source, 99).header.release).toBe(99);
  });

  it('reads a file larger than one chunk, the digest still the sections’', async () => {
    // The fixture's header, then 20 MiB of sections: the core refuses its layout, not its digest.
    const big = new Uint8Array(file.length - body.length + (20 << 20));
    big.set(file.subarray(0, file.length - body.length));
    big.fill(7, file.length - body.length);
    writeFileSync(join(dir, 'big.flat'), big);
    const source = await readDataFile(join(dir, 'big.flat'));
    expect(source.sha256).toBe(
      createHash('sha256')
        .update(big.subarray(file.length - body.length))
        .digest('hex')
    );
    expect(Buffer.from(source.bytes).equals(big)).toBe(true);
  });

  it('refuses a file that is not a data file before reading it', async () => {
    writeFileSync(join(dir, 'short.flat'), 'RANLYS');
    writeFileSync(join(dir, 'other.flat'), 'something else, longer than sixteen bytes');
    await expect(readDataFile(join(dir, 'short.flat'))).rejects.toThrow(DataFileError);
    await expect(readDataFile(join(dir, 'other.flat'))).rejects.toThrow(/refused \(magic\)/);
  });

  it('hands over a changed file’s own digest, which the core refuses', async () => {
    const changed = file.slice();
    changed[changed.length - 1] = (changed.at(-1) ?? 0) ^ 1;
    writeFileSync(join(dir, 'changed.flat'), changed);
    const read = await readDataFile(join(dir, 'changed.flat'));
    expect(read.sha256).toBe(
      createHash('sha256')
        .update(changed.subarray(file.length - body.length))
        .digest('hex')
    );
    expect(() => readData(read, 99)).toThrow(/refused \(checksum\)/);
  });

  it('refuses a file that shrinks while it is read, rather than reading for ever', async () => {
    const big = new Uint8Array(file.length + (20 << 20));
    big.set(file);
    writeFileSync(join(dir, 'shrinking.flat'), big);
    Object.assign(shrink, { file: join(dir, 'shrinking.flat'), to: 10 << 20 });
    try {
      await expect(readDataFile(join(dir, 'shrinking.flat'))).rejects.toThrow(
        /shrinking\.flat ended at 10485760 bytes of/
      );
    } finally {
      shrink.file = '';
    }
  }, 5_000);
});
