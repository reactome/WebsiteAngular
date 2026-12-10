import { type Page, type Route } from '@playwright/test';
import { test, expect } from './support/backend';

/**
 * A claim from the Person page (spec 031 T023): the buttons and their
 * counts, the confirmation, the progress view, the summary and the errors.
 * The test answers `/orcid/**` itself (plan.md), and the person's four lists
 * with placeholder events, so the counts are known: three pathways
 * authored, two reviewed (one of them among the three), one reaction
 * authored and none reviewed (US2 scenario 7). The person is the
 * recordings', with the stub's placeholder iD written in (FR-026).
 * C26, C28, C29, C30, C31, C32, C33.
 */

const LOAD = 60_000;
const AUTHOR = '69596';
const PAGE = `/content/detail/person/${AUTHOR}`;
const PLACEHOLDER = '0000-0000-0000-001X';

const event = (n: number) => ({
  dbId: n,
  stId: `R-HSA-${n}`,
  displayName: `Placeholder event ${n}`,
  speciesName: 'Homo sapiens',
  dateTime: '2020-01-01',
  authorDbId: Number(AUTHOR),
  labels: [],
});
const LISTS: Record<string, unknown[]> = {
  authoredPathways: [1, 2, 3].map(event),
  reviewedPathways: [3, 4].map(event),
  authoredReactions: [10].map(event),
  reviewedReactions: [],
};

interface Job {
  kind: 'claim' | 'remove';
  state: 'running' | 'finished' | 'stopped';
  total: number;
  done: number;
  added: number;
  alreadyPresent: number;
  removed: number;
  alreadyGone: number;
  failed: number;
  message?: string;
}
const job = (more: Partial<Job>): Job => ({
  kind: 'claim',
  state: 'running',
  total: 5,
  done: 0,
  added: 0,
  alreadyPresent: 0,
  removed: 0,
  alreadyGone: 0,
  failed: 0,
  ...more,
});

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/**
 * Signed in as the page's person. `claim` answers POST /orcid/claim (the
 * claims are kept); `jobs` answers GET /orcid/job in turn, the last again.
 */
async function serve(
  page: Page,
  options: {
    claim?: (route: Route) => Promise<void>;
    jobs?: ((route: Route) => Promise<void>)[];
  } = {}
) {
  const claims: unknown[] = [];
  const jobs = options.jobs ?? [(route: Route) => json(route, 404, { code: 'orcid.no-job' })];
  let polled = 0;
  await page.route(/\/orcid\/status\/?(\?|$)/, (route) =>
    json(route, 200, {
      enabled: true,
      signedIn: true,
      orcid: PLACEHOLDER,
      // The sandbox's, as on the test site: the summary links where the status says (T032).
      record: `https://sandbox.orcid.org/${PLACEHOLDER}`,
      name: 'Placeholder Researcher',
    })
  );
  // No work Reactome added yet: the removal control stays away (T031).
  await page.route(/\/orcid\/works\/?(\?|$)/, (route) => json(route, 200, []));
  await page.route(/\/orcid\/job\/?(\?|$)/, (route) => {
    const answer = jobs[Math.min(polled, jobs.length - 1)];
    polled++;
    return answer ? answer(route) : json(route, 404, {});
  });
  await page.route(/\/orcid\/claim\/?(\?|$)/, async (route) => {
    claims.push(route.request().postDataJSON());
    await (options.claim ?? ((r: Route) => json(r, 202, job({}))))(route);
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
  for (const [key, list] of Object.entries(LISTS))
    await page.route(new RegExp(`/data/person/${AUTHOR}/${key}(\\?|$)`), (route) =>
      json(route, 200, list)
    );
  return { claims, polls: () => polled };
}

const claimAll = (page: Page) => page.getByRole('button', { name: /^Claim all your works/ });
const confirm = (page: Page) => page.getByRole('dialog', { name: 'Claim your works?' });

async function open(page: Page) {
  await page.goto(PAGE);
  await expect(claimAll(page)).toBeVisible({ timeout: LOAD });
}

test.describe('Claiming from the Person page', () => {
  test('counts each work once, and shows a button only beside a list with rows (C28, C29)', async ({
    page,
  }) => {
    await serve(page);
    await open(page);
    await expect(claimAll(page)).toHaveText('Claim all your works (5)');
    for (const words of [
      'Claim authored pathways (3)',
      'Claim reviewed pathways (2)',
      'Claim authored reactions (1)',
    ])
      await expect(page.getByRole('button', { name: words })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Claim reviewed reactions/ })).toHaveCount(0);
  });

  test('asks first, and Cancel sends nothing (C30)', async ({ page }) => {
    const { claims } = await serve(page);
    await open(page);
    await claimAll(page).click();
    await expect(confirm(page)).toContainText(
      '4 pathways and 1 reaction will be added to your ORCID record.'
    );
    await expect(confirm(page)).toContainText('Alternatively, you can claim only the pathways');
    await confirm(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(confirm(page)).toBeHidden();

    await page.getByRole('button', { name: 'Claim reviewed pathways (2)' }).click();
    await expect(confirm(page)).toContainText(
      '2 reviewed pathways will be added to your ORCID record.'
    );
    await expect(confirm(page)).not.toContainText('Alternatively');
    await confirm(page).getByRole('button', { name: 'Cancel' }).click();
    expect(claims).toEqual([]);
  });

  test('shows the progress, waits out the rate limit, then the summary (C31, C32)', async ({
    page,
  }) => {
    const { claims } = await serve(page, {
      jobs: [
        // The page's first look, before any claim: none.
        (route) => json(route, 404, { code: 'orcid.no-job' }),
        // The web server's rate limit: waited out, never shown.
        (route) =>
          route.fulfill({ status: 503, contentType: 'text/html', body: '<html>503</html>' }),
        (route) => json(route, 200, job({ done: 3, added: 3 })),
        (route) =>
          json(route, 200, job({ state: 'finished', done: 5, added: 4, alreadyPresent: 1 })),
      ],
    });
    await open(page);
    await claimAll(page).click();
    await confirm(page).getByRole('button', { name: 'Claim', exact: true }).click();
    expect(claims).toEqual([
      {
        person: Number(AUTHOR),
        lists: [
          'authored-pathways',
          'reviewed-pathways',
          'authored-reactions',
          'reviewed-reactions',
        ],
      },
    ]);
    const progress = page.getByRole('status').filter({ hasText: 'Claiming your works' });
    await expect(progress).toContainText('0 of 5 works');
    await expect(progress).toContainText(
      'This goes on if you leave this page; come back to see how it ended.'
    );
    await expect(claimAll(page)).toBeDisabled();
    await expect(
      page.getByRole('button', { name: 'Disconnect Reactome from my ORCID' })
    ).toBeDisabled();
    await expect(progress).toContainText('3 of 5 works', { timeout: 10_000 });

    const summary = page.getByRole('dialog', { name: 'Claiming finished' });
    await expect(summary).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(summary.locator('dt')).toHaveText([
      'Works sent',
      'Added to your ORCID record',
      'Already in your record',
    ]);
    await expect(summary.locator('dd')).toHaveText(['5', '4', '1']);
    await expect(summary.getByRole('link', { name: 'Visit your ORCID record' })).toHaveAttribute(
      'href',
      `https://sandbox.orcid.org/${PLACEHOLDER}`
    );
    await summary.getByRole('button', { name: 'Close' }).click();
    await expect(claimAll(page)).toBeEnabled();
  });

  test('shows a job already running when the page opens (C31)', async ({ page }) => {
    await serve(page, { jobs: [(route) => json(route, 200, job({ done: 2 }))] });
    await open(page);
    await expect(page.getByRole('status').filter({ hasText: 'Claiming your works' })).toContainText(
      '2 of 5 works'
    );
    await expect(claimAll(page)).toBeDisabled();
  });

  test('offers sign-in when the sign-in has ended, never the fallback (C26, C33)', async ({
    page,
  }) => {
    await serve(page, {
      claim: (route) =>
        json(route, 401, {
          status: 401,
          code: 'orcid.signed-out',
          message: 'Your ORCID sign-in has ended; please sign in again.',
        }),
    });
    await open(page);
    await claimAll(page).click();
    await confirm(page).getByRole('button', { name: 'Claim', exact: true }).click();
    const error = page.getByRole('alertdialog');
    await expect(error).toContainText('Your ORCID sign-in has ended; please sign in again.');
    await expect(error).not.toContainText('Something went wrong');
    await expect(error.getByRole('link', { name: 'Sign in with ORCID' })).toBeVisible();
  });

  test("shows an error's message, and the fallback for an answer that is not one (C33)", async ({
    page,
  }) => {
    let answer = 0;
    await serve(page, {
      claim: (route) =>
        answer++ === 0
          ? json(route, 409, {
              status: 409,
              code: 'orcid.job-running',
              message: 'A claim or removal is already running for your ORCID record.',
            })
          : route.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad Gateway</h1>' }),
    });
    await open(page);
    const error = page.getByRole('alertdialog');
    for (const words of [
      'A claim or removal is already running for your ORCID record.',
      'Something went wrong; please try again.',
    ]) {
      await claimAll(page).click();
      await confirm(page).getByRole('button', { name: 'Claim', exact: true }).click();
      await expect(error).toContainText(words);
      await expect(error).not.toContainText('Bad Gateway');
      await expect(error.getByRole('link', { name: 'Sign in with ORCID' })).toHaveCount(0);
      await error.getByRole('button', { name: 'Close' }).click();
    }
  });
});
