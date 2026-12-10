#!/usr/bin/env node
/**
 * Renders the app's icons from the Reactome isotype (spec 036, research R4):
 * each row of ICONS, drawn by Chromium at its size and written as a PNG.
 * The PNGs are committed; run this again only when the logo changes.
 *
 *   node tools/app-icons/generate.ts
 */
import { chromium } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ICONS, OUT_DIR, SOURCE } from './icons.ts';

const svg = (await readFile(SOURCE)).toString('base64');
const browser = await chromium.launch();
try {
  await mkdir(OUT_DIR, { recursive: true });
  for (const icon of ICONS) {
    const page = await browser.newPage({
      viewport: { width: icon.size, height: icon.size },
      deviceScaleFactor: 1,
    });
    const size = `${String(icon.size)}px`;
    const side = String(Math.round(icon.size * icon.mark));
    const fill = icon.tile
      ? `background:#ffffff;border-radius:${String(Math.round(icon.size * icon.tile))}px`
      : `background:${icon.background ?? 'transparent'}`;
    await page.setContent(
      `<body style="margin:0;background:transparent"><div style="width:${size};height:${size};` +
        `display:grid;place-items:center;${fill}">` +
        `<img src="data:image/svg+xml;base64,${svg}" width="${side}" height="${side}"></div></body>`
    );
    await page.locator('img').evaluate((img: HTMLImageElement) => img.decode());
    const png = await page.screenshot({ omitBackground: !icon.background });
    await writeFile(path.join(OUT_DIR, icon.file), png);
    console.log(
      `${icon.file}: ${String(icon.size)}×${String(icon.size)}, ${String(png.length)} bytes`
    );
    await page.close();
  }
} finally {
  await browser.close();
}
