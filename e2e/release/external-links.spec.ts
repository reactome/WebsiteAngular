import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from '../support/release-guard';
import { crawl, releasePages } from '../support/navigation-crawl';
import { allLinks } from '../../projects/website-angular/src/scripts/check-links';
import parseFrontmatter from '../../projects/website-angular/src/utils/parseFrontmatter';
import {
  checkAll,
  databaseExamples,
  databases,
  gather,
  identifiersByDatabase,
  markdown,
  OWN_HOSTS,
  report,
  USER_AGENT,
} from '../../tools/release-check/external-links.ts';

/**
 * The external-link report (tools/release-check/external-links.ts): every link
 * from the site to another site, and one example of every database link the
 * site builds from the release's graph, each asked once, politely.
 *
 * It fails only when it could not gather links: a broken outside link is for a
 * person to read about, not a failed release (RELEASE-TESTING.md, "Review the
 * external-link report"). The report is attached to this test and written to
 * EXTERNAL_LINK_REPORT (default external-link-report/), as JSON and Markdown.
 */

const CONTENT = 'projects/website-angular/content';

/** Links in content files' front matter (an article's image, say), which check-links does not read. */
function frontMatterLinks(dir: string): { url: string; where: string }[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return frontMatterLinks(file);
    if (!/\.mdx?$/.test(entry.name)) return [];
    const { frontmatter } = parseFrontmatter(readFileSync(file, 'utf8'));
    return Object.values(frontmatter)
      .flatMap((value: unknown): unknown[] =>
        Array.isArray(value) ? (value as unknown[]) : [value]
      )
      .filter(
        (value): value is string => typeof value === 'string' && /^https?:\/\//i.test(value.trim())
      )
      .map((url) => ({ url, where: `${file} (front matter)` }));
  });
}

test('the external-link report', async ({ page, request, baseURL }, testInfo) => {
  // About a thousand links, one at a time: a slow outside site costs its timeout.
  test.setTimeout(120 * 60 * 1000);
  const site = baseURL ?? '';

  // What the pages draw, as well as what is written: a link a page builds at
  // run time is in no file. Every page the release crawl opens (the
  // navigation's, the router's and the content's), read once rendered.
  await page.goto('/');
  await expect(page.locator('app-navigation-bar')).toBeVisible({ timeout: 60_000 });
  const pages = await releasePages(page);
  expect(pages.length, 'pages to open').toBeGreaterThan(90);
  const origin = new URL(site).origin;
  const rendered = (await crawl(page, pages, { links: true })).links.filter(
    (link) => new URL(link.url).origin !== origin
  );

  const written = [
    ...allLinks().map((link) => ({ url: link.url, where: `${link.file}:${link.line}` })),
    ...frontMatterLinks(CONTENT),
    ...rendered,
  ];

  // The database templates, each with an identifier the release really has.
  const get = async (where: string) => {
    const response = await request.get(where);
    return response.ok() ? ((await response.json()) as unknown) : null;
  };
  const known = await databases(get);
  expect(known.length, 'the release lists its reference databases').toBeGreaterThan(20);
  const { examples, without } = databaseExamples(known, await identifiersByDatabase(get));
  expect(examples.length, 'example links made from database templates').toBeGreaterThan(20);

  const ownHosts = [...OWN_HOSTS, new URL(site).hostname.toLowerCase()];
  const { outside, own, people } = gather([...written, ...examples], ownHosts);
  // A floor: the content links to hundreds of other sites, so far fewer means
  // the gathering broke, not that the site stopped linking out.
  expect(outside.length, 'outside links gathered').toBeGreaterThan(300);
  console.log(
    `Checking ${outside.length} outside links; ${own.length} to the site itself, not asked`
  );

  const results = await checkAll(
    outside,
    {
      fetch,
      timeoutMs: 20_000,
      userAgent: USER_AGENT,
      pauseMs: 2_000,
      // Not even by a redirect: an old address of ours forwarding to the site.
      refused: (host) => ownHosts.includes(host),
    },
    (done, of) => {
      if (done % 100 === 0 || done === of) console.log(`  ${done} of ${of}`);
    }
  );
  const r = report(site, own, results, without, people);
  const json = JSON.stringify(r, null, 2);
  const text = markdown(r);

  const dir = process.env['EXTERNAL_LINK_REPORT'] || 'external-link-report';
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'external-links.json'), json);
  writeFileSync(path.join(dir, 'external-links.md'), text);
  await testInfo.attach('external-links.md', { body: text, contentType: 'text/markdown' });
  await testInfo.attach('external-links.json', { body: json, contentType: 'application/json' });
  console.log(
    `External links: ${r.counts.ok} ok, ${r.counts.broken} broken, ${r.counts.suspect} suspect, ` +
      `${r.counts.moved} moved, ` +
      `${r.counts.blocked} refused the check; report in ${dir}/`
  );
});
