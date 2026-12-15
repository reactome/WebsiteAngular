#!/usr/bin/env node
/**
 * Renders the site's default link card (spec 038 T015, contracts/head.md):
 * the picture a page shared on social media or in a chat shows when it has no
 * picture of its own. 1200 × 630, the size Open Graph readers ask for: the
 * Reactome logo's light version (drawn for dark backgrounds) on the home
 * page's teal, with what the site is beneath. Drawn by Chromium from the
 * committed logo, as the app's icons are (tools/app-icons/generate.ts). The
 * PNG is committed; run this again only when the logo or the colours change.
 *
 *   node tools/site-head/share-card.ts
 */
import { chromium } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..', '..');
const LOGO = path.join(
  ROOT,
  'projects/website-angular/public/uploads/about/logo/Reactome_Imagotype_Negative.svg'
);
const OUT = path.join(ROOT, 'projects/website-angular/src/assets/share/reactome-card.png');
const WIDTH = 1200;
const HEIGHT = 630;

const logo = (await readFile(LOGO)).toString('base64');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: WIDTH, height: HEIGHT },
    deviceScaleFactor: 1,
  });
  // The home page hero's gradient (home-page.component.scss). Arial where the
  // host has it, else its sans-serif: the committed PNG was drawn with Arial,
  // and a re-render elsewhere may differ in the line beneath the logo.
  await page.setContent(
    `<body style="margin:0">` +
      `<div style="width:${String(WIDTH)}px;height:${String(HEIGHT)}px;box-sizing:border-box;` +
      `display:flex;flex-direction:column;align-items:center;justify-content:center;gap:40px;` +
      `background:linear-gradient(180deg,#00798f 0%,#006781 42%,#00485c 100%);` +
      `font-family:Arial,Helvetica,sans-serif;color:#ffffff">` +
      `<img src="data:image/svg+xml;base64,${logo}" width="760" alt="">` +
      `<div style="font-size:44px;letter-spacing:0.5px">Pathway Knowledgebase</div>` +
      `</div></body>`
  );
  await page.locator('img').evaluate((img: HTMLImageElement) => img.decode());
  const png = await page.screenshot({ type: 'png' });
  await mkdir(path.dirname(OUT), { recursive: true });
  await writeFile(OUT, png);
  console.log(
    `${path.relative(ROOT, OUT)}: ${String(WIDTH)}×${String(HEIGHT)}, ${String(png.length)} bytes`
  );
} finally {
  await browser.close();
}
