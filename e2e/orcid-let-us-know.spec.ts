import { type Page, type Route } from '@playwright/test';
import { test, expect } from './support/backend';

/**
 * "Let us know your ORCID" (spec 031 T024, FR-038): the form on a Person
 * page with no iD, for a signed-in visitor, sent to the content service's
 * contact endpoint. The test answers `/orcid/**`, the person, the site key
 * and the contact endpoint itself, and stands in for Turnstile's widget, so
 * nothing reaches Cloudflare. Placeholders only (FR-026). C20, C36.
 */

const LOAD = 60_000;
const AUTHOR = '69596';
const PAGE = `/content/detail/person/${AUTHOR}`;
const RESEARCHER = '0000-0002-1825-0097';

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** Signed in, on a Person with no iD; the contact endpoint answers `status`. Answers the bodies sent. */
async function serve(page: Page, status: number) {
  const sent: URLSearchParams[] = [];
  // Turnstile's widget, solved at once: the page loads no script when one is there.
  await page.addInitScript(() => {
    (window as unknown as { turnstile: unknown }).turnstile = {
      render: (_host: HTMLElement, options: { callback: (token: string) => void }) => {
        setTimeout(() => options.callback('placeholder-token'), 0);
        return 'widget';
      },
      reset: () => undefined,
      remove: () => undefined,
    };
  });
  await page.route(/\/orcid\/status\/?(\?|$)/, (route) =>
    json(route, 200, {
      enabled: true,
      signedIn: true,
      orcid: RESEARCHER,
      name: 'Placeholder Researcher',
    })
  );
  await page.route(/\/orcid\/job\/?(\?|$)/, (route) => json(route, 404, { code: 'orcid.no-job' }));
  // The site's own route for the key, not the content service's endpoint.
  await page.route(
    (url) => url.pathname === '/contact',
    (route) => json(route, 200, { sitekey: '1x00000000000000000000AA' })
  );
  await page.route(/\/ContentService\/contact\/?(\?|$)/, (route) => {
    sent.push(new URLSearchParams(route.request().postData() ?? ''));
    return route.fulfill({ status, body: '' });
  });
  await page.route(new RegExp(`/data/person/${AUTHOR}(\\?|$)`), (route) =>
    json(route, 200, {
      dbId: Number(AUTHOR),
      displayName: 'Placeholder Person',
      schemaClass: 'Person',
      className: 'Person',
    })
  );
  return { sent };
}

const dialog = (page: Page) => page.getByRole('dialog', { name: /^Please share your ORCID iD/ });

async function fill(page: Page) {
  await page.goto(PAGE);
  await page.getByRole('button', { name: 'Let us know your ORCID' }).click({ timeout: LOAD });
  await expect(dialog(page)).toBeVisible();
  await dialog(page).getByLabel('E-mail address').fill('researcher@example.org');
}

test.describe('Letting us know your ORCID', () => {
  test("fills the message with the iD and the page's address, and thanks for a sent one (C20, C36)", async ({
    page,
  }) => {
    const { sent } = await serve(page, 200);
    await fill(page);
    await expect(dialog(page).getByLabel('Name')).toHaveValue('Placeholder Researcher');
    await expect(dialog(page).getByLabel('Subject')).toHaveValue(
      '[ORCID] Please add my orcid into Reactome'
    );
    const message = dialog(page).getByLabel('Message');
    await expect(message).toHaveValue(new RegExp(`Please add my ORCID iD ${RESEARCHER}`));
    await expect(message).toHaveValue(new RegExp(`${PAGE}$`));
    await dialog(page).getByRole('button', { name: 'Send' }).click();
    await expect(dialog(page)).toContainText(
      'Thank you for contacting us. We will get back to you shortly.'
    );
    expect(sent).toHaveLength(1);
    expect(sent[0]?.get('subject')).toBe('[ORCID] Please add my orcid into Reactome');
    expect(sent[0]?.get('cf-turnstile-response')).toBe('placeholder-token');
    expect(sent[0]?.get('mailAddress')).toBe('researcher@example.org');
  });

  test('does not thank for a message the endpoint refused (C36)', async ({ page }) => {
    await serve(page, 400);
    await fill(page);
    await dialog(page).getByRole('button', { name: 'Send' }).click();
    await expect(dialog(page)).toContainText(
      'Your message could not be sent. Please try again, or write to the help desk.'
    );
    await expect(dialog(page)).not.toContainText('Thank you');
  });
});
