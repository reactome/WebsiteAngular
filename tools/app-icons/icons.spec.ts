/**
 * The committed icons against the manifest and ICONS (spec 036, research R4):
 * an icon resized or re-rendered by hand, or a manifest entry without its
 * file, fails here rather than as a silently dropped icon on a reader's phone.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ICONS, MANIFEST, OUT_DIR, ROOT, URL_DIR } from './icons.ts';

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}

const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8')) as { icons: ManifestIcon[] };

/** A PNG's width and height, from its header (the IHDR chunk, first). */
function pngSize(file: string): { width: number; height: number } {
  const bytes = readFileSync(file);
  if (
    bytes.subarray(1, 4).toString('latin1') !== 'PNG' ||
    bytes.subarray(12, 16).toString('latin1') !== 'IHDR'
  )
    throw new Error(`${file} is not a PNG`);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

describe('the app icons (spec 036)', () => {
  it('lists in the manifest every icon but the head-only one, as ICONS has it', () => {
    expect(manifest.icons).toEqual(
      ICONS.filter((icon) => icon.purpose !== 'head').map((icon) => ({
        src: URL_DIR + icon.file,
        sizes: `${String(icon.size)}x${String(icon.size)}`,
        type: 'image/png',
        purpose: icon.purpose,
      }))
    );
  });

  it.each(ICONS.map((icon) => [icon.file, icon] as const))('has %s, at its size', (_file, icon) => {
    const file = path.join(OUT_DIR, icon.file);
    expect(existsSync(file)).toBe(true);
    expect(pngSize(file)).toEqual({ width: icon.size, height: icon.size });
  });

  it('names in the page head the iOS icon that is committed', () => {
    const head = readFileSync(path.join(ROOT, 'src/index.html'), 'utf8');
    const ios = ICONS.find((icon) => icon.purpose === 'head');
    expect(ios).toBeDefined();
    expect(head).toContain(
      `<link rel="apple-touch-icon" href="${URL_DIR.slice(1)}${ios?.file ?? ''}" />`
    );
  });
});
