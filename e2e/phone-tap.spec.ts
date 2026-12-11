import { test, expect } from './support/backend';
import { DESKTOP, PHONES, expectNoOverflow } from './support/phone';
import {
  DIAGRAM,
  DIAGRAM_NAME,
  OVERVIEW_LEAF,
  overviewLeaf,
  overviewPlace,
  divider,
  drag,
  emptySpot,
  handle,
  moleculeOf,
  offSections,
  openDiagram,
  openIllustration,
  placeOf,
  sectionOf,
  selected,
  summary,
  zoomIn,
  type Cy,
} from './support/sheet-tap';

// Spec 034, User Story 6, T029: on a phone a tap selects. A tap on a molecule
// selects it as a click does (outlined, written to the address), raises the
// sheet to half and, the diagram now shorter, keeps the molecule in view above
// it; under the sheet's handle, now the molecule's name, a line says its type,
// compartment and stable id, with its Details page and Share. A tap on empty
// space clears the selection and lowers the sheet; a drag moves the diagram
// and selects nothing. A tap on a section of an illustration, where svg-pan-zoom
// takes the touch and no click followed, selects it too, and a pathway of the
// overview raises the sheet as well. A link with a selection opens the sheet
// at half. At 1280 px a click selects as before, with no sheet.
//
// The touches are the browser's own (CDP's Input.dispatchTouchEvent and
// Playwright's touchscreen), so the views see a finger, as on a phone.

// Each test boots the Pathway Browser and waits for a view to draw.
test.describe.configure({ timeout: 3 * 60 * 1000 });

for (const { name: screen, use } of PHONES) {
  test.describe(screen, () => {
    test.use(use);

    test('a tap on a molecule selects it, raises the sheet and keeps the molecule in view', async ({
      page,
    }) => {
      await openDiagram(page, DIAGRAM);
      await expect(divider(page)).toHaveAttribute('aria-valuetext', "Peek: the pathway's name");
      await expect(handle(page)).toHaveText(DIAGRAM_NAME);
      await zoomIn(page);
      const molecule = await moleculeOf(page, true);
      await page.touchscreen.tap(molecule.x, molecule.y);

      // Selected, as a click selects: in the address, and outlined.
      await expect.poll(() => selected(page)).toBe(molecule.stId);
      expect(
        await page.evaluate((stId) => {
          const host = document.querySelector('cr-diagram #cytoscape') as
            (HTMLElement & { _cyreg?: { cy?: Cy } }) | null;
          return (
            host?._cyreg?.cy
              ?.elements(':selected')
              .toArray()
              .some((e) => e.data('graph.stId') === stId) ?? false
          );
        }, molecule.stId)
      ).toBe(true);
      // The sheet at half, telling of it.
      await expect(divider(page)).toHaveAttribute('aria-valuetext', 'Half height');
      await expect(handle(page)).not.toHaveText(DIAGRAM_NAME);
      await expect(summary(page)).toContainText(molecule.stId);
      await expect(summary(page).getByRole('link', { name: 'Details page' })).toHaveAttribute(
        'href',
        `/content/detail/${molecule.stId}`
      );
      await expect(summary(page).getByRole('button', { name: 'Share' })).toBeVisible();
      // Above the sheet: whole in the shorter view.
      await expect
        .poll(
          async () => {
            const { box, height, width } = await placeOf(page, molecule.stId);
            return box.y1 >= 0 && box.y2 <= height && box.x1 >= 0 && box.x2 <= width;
          },
          { message: 'the molecule is above the sheet' }
        )
        .toBe(true);
      await expectNoOverflow(page);
    });

    test('a tap on empty space clears the selection and lowers the sheet', async ({ page }) => {
      await openDiagram(page, DIAGRAM);
      const molecule = await moleculeOf(page);
      await page.touchscreen.tap(molecule.x, molecule.y);
      await expect.poll(() => selected(page)).toBe(molecule.stId);
      await expect(divider(page)).toHaveAttribute('aria-valuetext', 'Half height');
      // Once the molecule has been brought into view.
      await page.waitForTimeout(1000);
      const spot = await emptySpot(page);
      await page.touchscreen.tap(spot.x, spot.y);
      await expect.poll(() => selected(page)).toBeNull();
      await expect(divider(page)).toHaveAttribute('aria-valuetext', "Peek: the pathway's name");
      await expect(handle(page)).toHaveText(DIAGRAM_NAME);
      await expect(summary(page)).toHaveCount(0);
    });

    test('a drag moves the diagram and selects nothing', async ({ page }) => {
      await openDiagram(page, DIAGRAM);
      const molecule = await moleculeOf(page);
      const pan = () =>
        page.evaluate(() => {
          const host = document.querySelector('cr-diagram #cytoscape') as
            (HTMLElement & { _cyreg?: { cy?: Cy } }) | null;
          const at = host?._cyreg?.cy?.pan();
          if (!at) throw new Error('no diagram');
          return at;
        });
      const before = await pan();
      // Starting on the molecule, which a tap would have selected.
      await drag(page, molecule, { x: 0, y: -120 });
      await expect.poll(async () => (await pan()).y).toBeLessThan(before.y - 60);
      await page.waitForTimeout(500);
      expect(selected(page)).toBeNull();
      await expect(divider(page)).toHaveAttribute('aria-valuetext', "Peek: the pathway's name");
    });

    test('Share copies the address of the selection where there is no share sheet', async ({
      page,
      context,
    }) => {
      await page.addInitScript(() => {
        Reflect.deleteProperty(Navigator.prototype, 'share');
      });
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await openDiagram(page, DIAGRAM);
      await page.evaluate(() => navigator.clipboard.writeText(''));
      const molecule = await moleculeOf(page);
      await page.touchscreen.tap(molecule.x, molecule.y);
      const share = summary(page).getByRole('button', { name: 'Share' });
      await share.tap();
      const origin = new URL(page.url()).origin;
      await expect
        .poll(() => page.evaluate(() => navigator.clipboard.readText()))
        .toBe(`${origin}/PathwayBrowser/${DIAGRAM}?select=${molecule.stId}`);
      await expect(summary(page).locator('.status')).toHaveText('Link copied');
    });

    test('a link with a selection opens the sheet at half, telling of it', async ({ page }) => {
      await openDiagram(page, DIAGRAM);
      const molecule = await moleculeOf(page);
      await openDiagram(page, `${DIAGRAM}?select=${molecule.stId}`);
      await expect(divider(page)).toHaveAttribute('aria-valuetext', 'Half height');
      await expect(summary(page)).toContainText(molecule.stId);
    });

    test('a tap on a section of an illustration selects it and raises the sheet', async ({
      page,
    }) => {
      await openIllustration(page);
      const section = await sectionOf(page);
      await page.touchscreen.tap(section.x, section.y);
      await expect.poll(() => selected(page)).toMatch(/^R-HSA-\d+$/);
      await expect(divider(page)).toHaveAttribute('aria-valuetext', 'Half height');
      await expect(summary(page)).toContainText(selected(page) ?? 'none');
    });

    test('on an illustration, a tap off the sections clears, and a drag that comes back selects nothing', async ({
      page,
    }) => {
      await openIllustration(page);
      const section = await sectionOf(page);
      await page.touchscreen.tap(section.x, section.y);
      await expect.poll(() => selected(page)).toMatch(/^R-HSA-\d+$/);
      await expect(divider(page)).toHaveAttribute('aria-valuetext', 'Half height');
      await page.waitForTimeout(1000);
      const spot = await offSections(page);
      await page.touchscreen.tap(spot.x, spot.y);
      await expect.poll(() => selected(page)).toBeNull();
      await expect(divider(page)).toHaveAttribute('aria-valuetext', "Peek: the pathway's name");

      // Out 120 px and back, lifted over the section it went down on, once
      // the sheet is down and the illustration fitted to the space it left.
      await page.waitForTimeout(1000);
      const again = await sectionOf(page);
      await drag(page, again, { x: 0, y: -120 }, true);
      await page.waitForTimeout(500);
      expect(selected(page)).toBeNull();
      await expect(divider(page)).toHaveAttribute('aria-valuetext', "Peek: the pathway's name");
    });

    test('at peek the summary is out of reach', async ({ page }) => {
      await openDiagram(page, DIAGRAM);
      const molecule = await moleculeOf(page);
      await page.touchscreen.tap(molecule.x, molecule.y);
      await expect(divider(page)).toHaveAttribute('aria-valuetext', 'Half height');
      await expect(summary(page)).not.toHaveAttribute('inert');
      await summary(page).locator('button.share').focus();
      await expect(summary(page).locator('button.share')).toBeFocused();
      // Lowered by hand, the selection kept.
      await handle(page).tap();
      await expect(divider(page)).toHaveAttribute('aria-valuetext', "Peek: the pathway's name");
      expect(selected(page)).toBe(molecule.stId);
      await expect(summary(page)).toHaveAttribute('inert');
      // Nor reached by the keyboard: focus does not land on its buttons.
      const share = summary(page).locator('button.share');
      await share.focus();
      await expect(share).not.toBeFocused();
    });

    test('a tap on a pathway of the overview selects it, raises the sheet and keeps it in view', async ({
      page,
    }) => {
      const cell = await overviewLeaf(page);
      await page.touchscreen.tap(cell.x, cell.y);
      await expect.poll(() => selected(page)).toBe(OVERVIEW_LEAF);
      await expect(divider(page)).toHaveAttribute('aria-valuetext', 'Half height');
      // The map drawn again in the space the sheet left, the pathway on it
      // (T046): drawn for the space it had, the map ran on under the sheet.
      const sheetTop = (await divider(page).boundingBox())?.y ?? 0;
      await expect
        .poll(async () => {
          const place = await overviewPlace(page, OVERVIEW_LEAF);
          return place.mapBottom <= sheetTop + 1 && place.bottom <= place.mapBottom;
        })
        .toBe(true);
      // Still selected once what is known of it has loaded.
      await expect(summary(page)).toBeVisible();
      expect(selected(page)).toBe(OVERVIEW_LEAF);
    });
  });
}

test.describe('a desktop', () => {
  test.use(DESKTOP);

  test('a click selects as before, with no sheet', async ({ page }) => {
    await openDiagram(page, DIAGRAM);
    const molecule = await moleculeOf(page);
    await page.mouse.click(molecule.x, molecule.y);
    await expect.poll(() => selected(page)).toBe(molecule.stId);
    await expect(handle(page)).toHaveCount(0);
    await expect(summary(page)).toHaveCount(0);
    await expect(divider(page)).toHaveAttribute('aria-valuetext', '20%');
  });
});
