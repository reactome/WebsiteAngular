import { type Page, type Route } from '@playwright/test';
import { test, expect } from './support/backend';

/**
 * Removing Reactome's works from the Person page (spec 031 T031, FR-042):
 * the control with its count from `GET /orcid/works`, the confirmation,
 * the progress view and the summary. The test answers `/orcid/**` itself
 * (plan.md); the person is the recordings', with the stub's placeholder iD
 * written in (FR-026). C43.
 */

const LOAD = 60_000;
const AUTHOR = '69596';
const PAGE = `/content/detail/person/${AUTHOR}`;
const PLACEHOLDER = '0000-0000-0000-001X';

const work = (n: number) => ({
  putCode: 1000 + n,
  stId: `R-HSA-${n}`,
  title: `Placeholder event ${n}`,
  type: 'data-set',
  createdDate: '2026-12-01T00:00:00Z',
  lastModifiedDate: '2026-12-01T00:00:00Z',
});

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const job = (more: Record<string, unknown>) => ({
  kind: 'remove',
  state: 'running',
  total: 3,
  done: 0,
  added: 0,
  alreadyPresent: 0,
  removed: 0,
  alreadyGone: 0,
  failed: 0,
  ...more,
});

/**
 * Signed in as the page's person, whose record holds `works` until a
 * removal ends; `ended` is the job the poll then answers. Answers what was
 * posted.
 */
async function serve(page: Page, works: unknown[], ended: Record<string, unknown> = {}) {
  let held = works;
  let started = false;
  const posted: string[] = [];
  await page.route(/\/orcid\/status\/?(\?|$)/, (route) =>
    json(route, 200, {
      enabled: true,
      signedIn: true,
      orcid: PLACEHOLDER,
      name: 'Placeholder Researcher',
    })
  );
  await page.route(/\/orcid\/works\/?(\?|$)/, (route) => json(route, 200, held));
  await page.route(/\/orcid\/job\/?(\?|$)/, (route) => {
    if (!started) return json(route, 404, { code: 'orcid.no-job' });
    held = [];
    return json(route, 200, job({ state: 'finished', done: 3, ...ended }));
  });
  await page.route(/\/orcid\/remove\/?(\?|$)/, (route) => {
    posted.push(route.request().method());
    started = true;
    return json(route, 202, job({}));
  });
  // The person itself, from the test: a recording's person cannot be changed
  // in replay, where nothing answers behind the recordings. A placeholder (FR-026).
  await page.route(new RegExp(`/data/person/${AUTHOR}(\\?|$)`), (route) =>
    json(route, 200, {
      dbId: Number(AUTHOR),
      displayName: 'Placeholder Person',
      schemaClass: 'Person',
      className: 'Person',
      orcidId: PLACEHOLDER,
    })
  );
  return { posted };
}

const removeButton = (page: Page) =>
  page.getByRole('button', { name: /^Remove Reactome works from my ORCID record/ });
const confirm = (page: Page) =>
  page.getByRole('dialog', { name: 'Remove Reactome works from your ORCID record?' });
const signedIn = (page: Page) => page.locator('.orcid-signed-in');

test.describe("Removing Reactome's works from the Person page", () => {
  test('shows the control only when the record holds a work Reactome added (C43)', async ({
    page,
  }) => {
    await serve(page, []);
    await page.goto(PAGE);
    await expect(signedIn(page)).toBeVisible({ timeout: LOAD });
    await expect(removeButton(page)).toHaveCount(0);
  });

  test('asks first with the count, then shows the progress and the summary (C43)', async ({
    page,
  }) => {
    const { posted } = await serve(page, [1, 2, 3].map(work), { removed: 2, alreadyGone: 1 });
    await page.goto(PAGE);
    await expect(removeButton(page)).toHaveText('Remove Reactome works from my ORCID record (3)', {
      timeout: LOAD,
    });
    await removeButton(page).click();
    await expect(confirm(page)).toContainText(
      '3 works that Reactome added will be removed from your ORCID record. Nothing else in your record changes. You can claim them again at any time from your Person page.'
    );
    await confirm(page).getByRole('button', { name: 'Cancel' }).click();
    expect(posted).toEqual([]);

    await removeButton(page).click();
    await confirm(page).getByRole('button', { name: 'Remove', exact: true }).click();
    expect(posted).toEqual(['POST']);
    await expect(
      page.getByRole('status').filter({ hasText: 'Removing Reactome works' })
    ).toContainText('0 of 3 works');
    await expect(removeButton(page)).toBeDisabled();

    const summary = page.getByRole('dialog', { name: 'Removing finished' });
    await expect(summary).toBeVisible({ timeout: 10_000 });
    await expect(summary.locator('dt')).toHaveText(['Removed', 'Already gone']);
    await expect(summary.locator('dd')).toHaveText(['2', '1']);
    await expect(summary.getByRole('link', { name: 'Visit your ORCID record' })).toBeVisible();
    await summary.getByRole('button', { name: 'Close' }).click();
    // The record holds none now: the control goes.
    await expect(removeButton(page)).toHaveCount(0);
  });

  test('says "Not removed" only when a work was not', async ({ page }) => {
    await serve(page, [1, 2, 3].map(work), { removed: 2, failed: 1 });
    await page.goto(PAGE);
    await removeButton(page).click({ timeout: LOAD });
    await confirm(page).getByRole('button', { name: 'Remove', exact: true }).click();
    const summary = page.getByRole('dialog', { name: 'Removing finished' });
    await expect(summary.locator('dt')).toHaveText(['Removed', 'Already gone', 'Not removed'], {
      timeout: 10_000,
    });
    await expect(summary.locator('dd')).toHaveText(['2', '0', '1']);
  });
});
