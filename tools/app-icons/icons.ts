/**
 * The app's icons (spec 036, research R4): one row per PNG, read by the script
 * that renders them and by the test that checks them against the manifest.
 */
import path from 'node:path';

export const ROOT = path.join(import.meta.dirname, '..', '..');

/** The mark they are made from: the isotype, without the word. */
export const SOURCE = path.join(
  ROOT,
  'projects/website-angular/public/uploads/about/logo/Reactome_Isotype_Positive.svg'
);

/** Where they are written, served at `/assets/app-icons/`. */
export const OUT_DIR = path.join(ROOT, 'projects/website-angular/src/assets/app-icons');
export const URL_DIR = '/assets/app-icons/';

/** The manifest, served at `/manifest.webmanifest`. */
export const MANIFEST = path.join(ROOT, 'public/manifest.webmanifest');

export interface AppIcon {
  file: string;
  size: number;
  /** The share of the side the mark takes, centred. */
  mark: number;
  /** A background, or none (transparent). */
  background?: string;
  /** A white tile with rounded corners on a transparent square, its radius a share of the side. */
  tile?: number;
  /** In the manifest, with this purpose; or only in the page's head (iOS). */
  purpose: 'any' | 'maskable' | 'head';
}

export const ICONS: readonly AppIcon[] = [
  // On a white tile: the mark's pale sheets, bare on a dark dock or launcher,
  // all but vanish.
  { file: 'app-icon-192.png', size: 192, mark: 0.72, tile: 0.2, purpose: 'any' },
  { file: 'app-icon-512.png', size: 512, mark: 0.72, tile: 0.2, purpose: 'any' },
  // A launcher crops a maskable icon to its own shape, keeping a circle 80 %
  // of the side across: the mark stays inside it, on an opaque square.
  {
    file: 'app-icon-maskable-512.png',
    size: 512,
    mark: 0.6,
    background: '#ffffff',
    purpose: 'maskable',
  },
  // iOS fills a transparent icon with black, and rounds the corners itself.
  { file: 'apple-touch-icon.png', size: 180, mark: 0.75, background: '#ffffff', purpose: 'head' },
];
