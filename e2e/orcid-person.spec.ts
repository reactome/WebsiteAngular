import { type Page } from '@playwright/test';
import { test, expect } from './support/backend';

/**
 * The Person page's ORCID controls (spec 031 T021, T022, and T031's
 * disconnect): driven by `GET /orcid/status`, which the test answers, as it
 * answers every `/orcid/` call (plan.md: the site's tests answer
 * `/orcid/**` themselves). The Person's answers are the recordings', with a
 * placeholder iD written into the person where a test needs one: the stub's
 * placeholders only (FR-026, C27). C24, C25, C29, C35, C39, C40.
 */

const LOAD = 60_000;
// The first author of Cell Cycle Checkpoints (R-HSA-69620), as person-errors.spec has them.
const AUTHOR = '69596';
const PAGE = `/content/detail/person/${AUTHOR}`;
/** The stub's placeholder iD, its final X recorded in upper case. */
const PLACEHOLDER = '0000-0000-0000-001X';
const RESEARCHER = '0000-0002-1825-0097';

type Status =
  | { enabled: false; signedIn: false }
  | { enabled: true; signedIn: false }
  | { enabled: true; signedIn: true; orcid: string; record: string; name: string };

const OFF: Status = { enabled: false, signedIn: false };
const OUT: Status = { enabled: true, signedIn: false };
// The sandbox's record, as on the test site: the site links where the status says (T032).
const recordOf = (orcid: string) => `https://sandbox.orcid.org/${orcid}`;
const signedIn = (orcid: string): Status => ({
  enabled: true,
  signedIn: true,
  orcid,
  record: recordOf(orcid),
  name: 'Placeholder Researcher',
});

/**
 * Answers `/orcid/status` with `status()` as it is when asked, and
 * `/orcid/disconnect` with 204, signing out; answers the person with the
 * recording's, its iD set to `orcidId` (or removed). Answers what was posted.
 */
async function orcid(page: Page, start: Status, orcidId: string | undefined) {
  let status = start;
  const posted: string[] = [];
  await page.route(/\/orcid\/status\/?(\?|$)/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(status) })
  );
  await page.route(/\/orcid\/disconnect\/?(\?|$)/, (route) => {
    posted.push(route.request().url());
    status = OUT;
    return route.fulfill({ status: 204 });
  });
  // The person itself, from the test: a recording's person cannot be changed
  // in replay, where nothing answers behind the recordings.
  await page.route(new RegExp(`/data/person/${AUTHOR}(\\?|$)`), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(personWith(orcidId)),
    })
  );
  return { posted };
}

/** A placeholder Person, with the iD given or none (FR-026). */
const personWith = (orcidId: string | undefined) => ({
  dbId: Number(AUTHOR),
  displayName: 'Placeholder Person',
  schemaClass: 'Person',
  className: 'Person',
  ...(orcidId ? { orcidId } : {}),
});

const heading = (page: Page) => page.locator('h1.person-name');
const signIn = (page: Page) => page.getByRole('link', { name: 'Sign in with ORCID' });
const disconnect = (page: Page) => page.getByRole('button', { name: 'Sign out of ORCID' });

async function open(page: Page, path = PAGE) {
  await page.goto(path);
  await expect(heading(page)).not.toBeEmpty({ timeout: LOAD });
}

test.describe("The Person page's ORCID controls", () => {
  test('show nothing while the feature is off', async ({ page }) => {
    await orcid(page, OFF, undefined);
    await open(page);
    await expect(page.locator('.person-meta dt', { hasText: 'ORCID' })).toHaveCount(0);
    await expect(signIn(page)).toHaveCount(0);
  });

  test('offer sign-in on a Person without an iD, coming back to this page (C29)', async ({
    page,
  }) => {
    await orcid(page, OUT, undefined);
    await open(page);
    const name = await heading(page).innerText();
    await expect(page.getByText(`Are you ${name}?`)).toBeVisible();
    await expect(signIn(page)).toHaveAttribute(
      'href',
      `/orcid/sign-in?return=${encodeURIComponent(PAGE)}`
    );
    await expect(disconnect(page)).toHaveCount(0);
  });

  test("show the signed-in iD on the person's own page, its x in either case (C35)", async ({
    page,
  }) => {
    await orcid(page, signedIn(PLACEHOLDER.toLowerCase()), PLACEHOLDER);
    await open(page);
    // As ORCID's guidelines ask (T032): the iD icon and the record's full address, linked to it.
    const iD = page.locator('.orcid-signed-in');
    await expect(iD).toHaveText(`Signed in with ORCID iD ${recordOf(PLACEHOLDER.toLowerCase())}`);
    const link = iD.getByRole('link', { name: recordOf(PLACEHOLDER.toLowerCase()) });
    await expect(link).toHaveAttribute('href', recordOf(PLACEHOLDER.toLowerCase()));
    await expect(link.getByRole('img', { name: 'ORCID iD icon' })).toHaveJSProperty(
      'complete',
      true
    );
    expect(
      await link.getByRole('img').evaluate((img: HTMLImageElement) => img.naturalWidth)
    ).toBeGreaterThan(0);
    await expect(page.locator('.orcid-notice')).toHaveCount(0);
    await expect(signIn(page)).toHaveCount(0);
    // The iD as text only: in no script or JSON-LD block (C39).
    const scripts = await page
      .locator('script')
      .evaluateAll((all) => all.map((one) => one.textContent).join('\n'));
    expect(scripts.toLowerCase()).not.toContain(PLACEHOLDER.toLowerCase());
  });

  test("say on another Person's page that the signed-in iD is not theirs (C24)", async ({
    page,
  }) => {
    await orcid(page, signedIn(RESEARCHER), PLACEHOLDER);
    await open(page);
    await expect(page.locator('.orcid-notice')).toHaveText(
      "The ORCID iD you are signed in with is not this person's ORCID iD."
    );
    await expect(page.locator('.orcid-signed-in')).toContainText(recordOf(RESEARCHER));
    await expect(disconnect(page)).toBeVisible();
    await expect(page.locator('.orcid-sign-out-note')).toHaveText(
      "Signing out also ends Reactome's access to your ORCID record. Works already added stay there."
    );
  });

  // Signing out also withdraws Reactome's access (FR-016), and the page says
  // so under the button: "Disconnect Reactome from my ORCID" read as unlinking
  // the Person from the iD (Dec 2026).
  test('disconnect only once confirmed, then offer sign-in again (C40)', async ({ page }) => {
    const { posted } = await orcid(page, signedIn(PLACEHOLDER), PLACEHOLDER);
    await open(page);
    await disconnect(page).click();
    const dialog = page.getByRole('dialog', {
      name: 'Sign out of ORCID?',
    });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(
      'Reactome will no longer be able to add works to your ORCID record.'
    );
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    expect(posted).toEqual([]);

    await disconnect(page).click();
    await dialog.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(signIn(page)).toBeVisible();
    expect(posted).toHaveLength(1);
  });

  test("say the sign-in's outcome, then take it out of the address (C25)", async ({ page }) => {
    await orcid(page, OUT, PLACEHOLDER);
    await open(page, `${PAGE}?orcid=failed&reason=state`);
    await expect(page.locator('.orcid-outcome')).toContainText(
      'The sign-in could not be completed; please try again.'
    );
    await expect(page.locator('.orcid-outcome')).toContainText('cookies');
    await expect(page).toHaveURL(new RegExp(`${PAGE}$`));
  });

  test('say a sign-in that returned to the home page failed', async ({ page }) => {
    await orcid(page, OUT, undefined);
    await page.goto('/?orcid=failed&reason=state');
    await expect(page.locator('.orcid-outcome')).toContainText(
      'The sign-in could not be completed; please try again.',
      { timeout: LOAD }
    );
    await expect(page).toHaveURL(/\/$/);
  });
});
