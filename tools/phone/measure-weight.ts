#!/usr/bin/env node
/**
 * How much each of spec 034's eight pages costs a phone (research,
 * "Measuring"): Chromium at 390×844 with a phone's user agent and touch, the
 * cache disabled, the bytes on the wire per response as the DevTools protocol
 * counts them (`encodedDataLength`), after the network is idle and 4 s more.
 * It sets one column of data-weight.md's table and keeps the others.
 *
 *   node tools/phone/measure-weight.ts <origin> [--token T] [--column NAME]
 *       [--out FILE] [--json FILE] [--map-to ADDRESS]
 *
 *   <origin>   the site, e.g. http://localhost:4200
 *   --token    an analysis token for the results page; without one, a small
 *              qualitative analysis is run on the site first to make one
 *   --column   the column's heading (default "Measured <today>")
 *   --out      the table's file (default specs/034-phone-layout/data-weight.md)
 *   --json     also write each page's largest responses here, to explain a number
 *   --map-to   resolve the origin's host name to this address instead, and
 *              accept its certificate: to measure a site on the machine itself
 *
 * Runs one page at a time, each in a fresh context; keep runs few and spaced
 * on a shared server.
 */
import { chromium, type Browser, type BrowserContext } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  PAGES,
  SAMPLE_IDENTIFIERS,
  cell,
  options,
  setColumn,
  tokenOf,
  weigh,
  type Response,
  type Weight,
} from './weight.ts';

const OUT = path.join(
  import.meta.dirname,
  '..',
  '..',
  'specs',
  '034-phone-layout',
  'data-weight.md'
);
const PHONE_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

let run;
try {
  run = options(process.argv.slice(2), new Date().toISOString().slice(0, 10), OUT);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
}
const { origin, column, out, json, mapTo } = run;

function phone(browser: Browser): Promise<BrowserContext> {
  return browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: PHONE_AGENT,
    ignoreHTTPSErrors: mapTo !== undefined,
  });
}

/** A token from a small qualitative run, posted from a page on the site as the form posts it. */
async function analyse(browser: Browser): Promise<string> {
  const context = await phone(browser);
  try {
    const page = await context.newPage();
    await page.goto(`${origin}/robots.txt`);
    const answer = await page.evaluate(async (body) => {
      const response = await fetch('/AnalysisService/identifiers/projection', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body,
      });
      if (!response.ok) throw new Error(`analysis answered ${response.status}`);
      const parsed: unknown = await response.json();
      return parsed;
    }, SAMPLE_IDENTIFIERS.join('\n'));
    return tokenOf(answer);
  } finally {
    await context.close();
  }
}

async function measure(browser: Browser, url: string): Promise<Weight> {
  const context = await phone(browser);
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    const responses = new Map<string, { -readonly [K in keyof Response]?: Response[K] }>();
    const entry = (id: string) => {
      const found = responses.get(id) ?? {};
      responses.set(id, found);
      return found;
    };
    cdp.on('Network.responseReceived', (event) => {
      Object.assign(entry(event.requestId), { url: event.response.url, type: event.type });
    });
    cdp.on('Network.loadingFinished', (event) => {
      entry(event.requestId).bytes = event.encodedDataLength;
    });
    try {
      await page.goto(url, { waitUntil: 'networkidle', timeout: 60_000 });
    } catch (error) {
      console.error(
        `${url}: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`
      );
    }
    await page.waitForTimeout(4_000);
    return weigh([...responses.values()]);
  } finally {
    await context.close();
  }
}

const browser = await chromium.launch({
  args: mapTo ? [`--host-resolver-rules=MAP ${new URL(origin).hostname} ${mapTo}`] : [],
});
try {
  const token = run.token ?? (await analyse(browser));
  const values = new Map<string, string>();
  const detail: Record<string, Weight> = {};
  for (const page of PAGES) {
    const weight = await measure(browser, origin + page.path + (page.analysis ? token : ''));
    values.set(page.label, cell(weight));
    detail[page.label] = weight;
    console.log(`${page.label}: ${cell(weight)}`);
  }
  const table = await readFile(out, 'utf8').catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return '';
    throw error;
  });
  await writeFile(out, setColumn(table, column, values));
  if (json) await writeFile(json, JSON.stringify({ origin, column, pages: detail }, null, 1));
} finally {
  await browser.close();
}
