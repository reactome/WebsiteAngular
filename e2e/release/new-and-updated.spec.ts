import type { APIRequestContext, Page } from '@playwright/test';
import type { DoiPathway, TocPathway } from '../../projects/contract/content.ts';
import { test, expect } from '../support/release-guard';

/**
 * The listings' NEW and UPDATED items are this release's (spec 035, research
 * R17, the middle set).
 *
 * The old procedure had a person open the Table of Contents and the DOI listing
 * after the switch and see that the items marked NEW carry the release's date.
 * Which pathways should be marked stays a curator's check (#check-toc-flags,
 * #check-doi-flags); what a test can say is that the marks on the page are the
 * release's own and that their dates fit them:
 *
 *   - each page's NEW and UPDATED counts are the counts in the release's own
 *     answer for it, and its filters show only items so marked;
 *   - a NEW item was released in this release: its date is no later than the
 *     database's release date, and later than every item not marked NEW, the
 *     newest of which are the previous release's;
 *   - an UPDATED item was released before this one: its date is no later than
 *     that newest unmarked date.
 *
 * Why not "the date is the release date": the release's own data does not say
 * that. Release 98's NEW pathways are dated two days before its database's
 * release date, and its UPDATED pathways carry their first release's date, most
 * with no revision date at all. The bounds above are what the data holds, and
 * a listing left on the previous release (its NEW items dated a release ago, or
 * the previous release's NEW items still marked) falls outside them.
 */

/** A listing's item: what the page and the release's answer both carry. */
type Item = Pick<TocPathway & DoiPathway, 'stId' | 'releaseDate' | 'releaseStatus'>;

/** The day of a date the service writes (`2026-09-16`, or with a time after it). */
function day(date: string | undefined): string {
  const found = /^\d{4}-\d{2}-\d{2}/.exec(date ?? '');
  if (!found) throw new Error(`not a date: ${JSON.stringify(date)}`);
  return found[0];
}

async function listing(request: APIRequestContext, path: string): Promise<Item[]> {
  const answer = await request.get(path);
  expect(answer.ok(), `${path} answered`).toBe(true);
  return (await answer.json()) as Item[];
}

/** The window this release's NEW items' dates fall in: (after, until]. */
async function releaseWindow(
  request: APIRequestContext
): Promise<{ after: string; until: string }> {
  const info = (await (await request.get('/ContentService/data/database/info')).json()) as {
    releaseDate?: string;
  };
  const until = day(info.releaseDate);
  // The DOI listing, not the Table of Contents: it is every pathway with a DOI,
  // so the previous release's new pathways are among its unmarked items.
  const unmarked = (await listing(request, '/ContentService/data/content/doi'))
    .filter((item) => item.releaseStatus !== 'NEW')
    .map((item) => day(item.releaseDate))
    .sort();
  const after = unmarked.at(-1);
  if (!after) throw new Error('the DOI listing has no item not marked NEW');
  return { after, until };
}

/** The rows the page shows with `status`'s filter on, as (status badge, date). */
type Status = 'NEW' | 'UPDATED';

/**
 * How a page words a status: its row badge, and what its results line says
 * with the filter on. The DOI listing names the pathway's status ("New
 * Pathway", doi.component.ts); the Table of Contents keeps the bare status.
 */
interface Words {
  badge: Record<Status, string>;
  filter: (status: Status) => string;
}
const DOI_WORDS: Words = {
  badge: { NEW: 'New Pathway', UPDATED: 'Updated Pathway' },
  filter: (status) => `marked "${DOI_WORDS.badge[status]}"`,
};
const TOC_WORDS: Words = {
  badge: { NEW: 'NEW', UPDATED: 'UPDATED' },
  filter: (status) => `with status "${status}"`,
};

async function filtered(page: Page, status: Status, words: Words) {
  const chip = page.locator(`.status-chip.${status.toLowerCase()}`);
  await chip.click();
  await expect(chip).toHaveClass(/\bactive\b/);
  await expect(page.locator('.results-info')).toContainText(words.filter(status));
  // The name, badge and date only: the other columns name people.
  return page.locator('table tbody tr:has(.col-date)').evaluateAll((rows) =>
    rows.map((row) => ({
      badges: [...row.querySelectorAll('.status-badge')].map((b) => b.textContent.trim()),
      date: row.querySelector('.col-date')?.textContent.trim() ?? '',
    }))
  );
}

/** The number in a filter chip: "NEW 4" is 4. */
async function chipCount(page: Page, status: 'NEW' | 'UPDATED'): Promise<number> {
  const text = await page.locator(`.status-chip.${status.toLowerCase()} .chip-count`).innerText();
  return Number(text.trim());
}

for (const [name, path, source, words] of [
  ['Table of Contents', '/content/toc', '/ContentService/data/content/toc', TOC_WORDS],
  ['DOI listing', '/content/doi', '/ContentService/data/content/doi', DOI_WORDS],
] as const) {
  test(
    `the NEW and UPDATED items in the ${name} are this release's`,
    { tag: '@middle' },
    async ({ page, request }) => {
      const { after, until } = await releaseWindow(request);
      const items = await listing(request, source);
      const marked = (status: string) => items.filter((item) => item.releaseStatus === status);
      const fresh = marked('NEW');
      const updated = marked('UPDATED');
      console.log(
        `${name}: ${fresh.length} NEW, ${updated.length} UPDATED; NEW dated after ${after}, by ${until}`
      );
      // A release with nothing new and nothing updated in a listing is either
      // a listing gone wrong or one a person should hear about.
      expect(fresh.length + updated.length, `${name} items marked NEW or UPDATED`).toBeGreaterThan(
        0
      );

      // The release's answer itself.
      for (const item of fresh) {
        const dated = day(item.releaseDate);
        expect(dated > after && dated <= until, `NEW ${item.stId} dated ${dated}`).toBe(true);
      }
      for (const item of updated) {
        expect(day(item.releaseDate) <= after, `UPDATED ${item.stId} released before`).toBe(true);
      }

      // And the page, as a reader has it.
      await page.goto(path);
      await expect(page.locator('.status-chip.new .chip-count')).toBeVisible({ timeout: 60_000 });
      expect(await chipCount(page, 'NEW'), `${name}'s NEW count`).toBe(fresh.length);
      expect(await chipCount(page, 'UPDATED'), `${name}'s UPDATED count`).toBe(updated.length);

      for (const status of ['NEW', 'UPDATED'] as const) {
        const rows = await filtered(page, status, words);
        const expected = status === 'NEW' ? fresh.length : updated.length;
        // The DOI listing shows 25 to a page.
        expect(rows.length, `${name}'s ${status} rows`).toBe(Math.min(expected, 25));
        for (const row of rows) {
          expect(row.badges, `a row under ${status}`).toEqual([words.badge[status]]);
          const shown = day(row.date);
          if (status === 'NEW') {
            expect(shown > after && shown <= until, `a NEW row dated ${shown}`).toBe(true);
          } else {
            expect(shown <= after, `an UPDATED row dated ${shown}`).toBe(true);
          }
        }
        // The filter off again, for the next.
        await page.locator(`.status-chip.${status.toLowerCase()}`).click();
      }
    }
  );
}
