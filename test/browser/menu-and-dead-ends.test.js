/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import assert from 'node:assert/strict';
import { after, before, suite, test } from 'node:test';
import {
  createBrowserSmokeRuntime,
  isSkippableBrowserRuntimeError,
  toBrowserRuntimeUnavailableReason,
} from '../../testing/browser/playwright-smoke-runtime.js';
import {
  installMetadataBrowserFixtures,
  markBoardsOfCanadaAddedInMetadataBrowserFixture,
  readMetadataBrowserFixtureState,
} from '../../testing/browser/metadata-browser-fixtures.js';
import { bootstrapAdminThroughUi, logoutThroughUi } from '../../testing/browser/operator-browser-helpers.js';
import { createRequesterThroughApi, loginRequesterThroughUi } from '../../testing/browser/user-browser-helpers.js';
import { resolveIntegrationTestRuntimeConfig } from '../../testing/integration/runtime-config.js';

const config = resolveIntegrationTestRuntimeConfig();

suite('Menus and dead ends', () => {
  let browserRuntime;
  let unavailableReason = null;

  before(async () => {
    try {
      browserRuntime = await createBrowserSmokeRuntime({ config });
    } catch (error) {
      if (!isSkippableBrowserRuntimeError(error)) throw error;
      unavailableReason = toBrowserRuntimeUnavailableReason(error);
    }
  }, { timeout: config.suiteSetupTimeoutMs });

  after(() => browserRuntime?.cleanup(), { timeout: config.suiteTeardownTimeoutMs });

  const jobsCounter = (page) => page.getByRole('link', { name: /^\d+ jobs?$/u });
  const healthBadge = (page) => page.locator('.hx-topbar-health-wrap > button');
  const menuLabels = (page) => page.locator('.hx-bottom-nav-item').evaluateAll(
    (links) => links.map((link) => link.getAttribute('aria-label')),
  );
  const path = (page) => new URL(page.url()).pathname;

  test('a Plex user has three menu items and no link that sends them back', { timeout: config.scenarioTimeoutMs }, async (t) => {
    if (unavailableReason) return t.skip(unavailableReason);

    await browserRuntime.runScenario(async ({ baseUrl, browserContext, page }) => {
      await installMetadataBrowserFixtures(browserContext);
      await browserContext.route('**/api/v1/library/release-radar*', (route) => route.fulfill({
        json: { recent: [{ artistName: 'Fixture artist', musicbrainzReleaseGroupId: 'mb-rg-new', releaseGroupTitle: 'New album' }], upcoming: [] },
      }));
      await bootstrapAdminThroughUi(page, { baseUrl });
      await jobsCounter(page).waitFor();
      await healthBadge(page).waitFor();
      await createRequesterThroughApi(page, { password: 'RequesterPass123!', username: 'listener' });
      await logoutThroughUi(page);
      await loginRequesterThroughUi(page, {
        baseUrl,
        beforeReadyNavigation: markBoardsOfCanadaAddedInMetadataBrowserFixture,
        initialPassword: 'RequesterPass123!',
        readyPassword: 'RequesterReady123!',
        username: 'listener',
      });

      await page.goto(`${baseUrl}/app`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('link', { exact: true, name: 'See all' }).waitFor();
      assert.deepEqual(await menuLabels(page), ['Home', 'Search', 'My Requests']);
      assert.equal(await jobsCounter(page).count(), 0);
      assert.equal(await healthBadge(page).count(), 0, 'only owners may read the health of the services');

      await page.getByRole('link', { exact: true, name: 'See all' }).click();
      await page.getByRole('heading', { level: 1, name: 'Releases' }).waitFor();
      assert.equal(path(page), '/app/new-releases');
      await page.getByRole('button', { name: 'Request New album' }).click();
      const dialog = page.getByRole('dialog', { name: 'Request this release?' });
      await dialog.getByRole('button', { name: 'Confirm request' }).click();
      await page.getByRole('list', { name: 'Recent releases' }).getByLabel('Status: Requested').waitFor();
      assert.equal((await readMetadataBrowserFixtureState(page)).mediaRequests.length, 1);

      await page.goto(`${baseUrl}/app`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('link', { exact: true, name: 'Discover artists' }).click();
      await page.getByRole('heading', { level: 1, name: 'Discover' }).waitFor();

      await page.goto(`${baseUrl}/app/missing`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('heading', { level: 1, name: 'Missing Music' }).waitFor();

      // Notifications link to these pages of the owner. Each has a page of their own for a Plex user.
      for (const [link, own] of [
        ['/app/activity/releases', '/app/new-releases'],
        ['/app/activity/wanted', '/app/my-requests'],
        ['/app/downloader', '/app/my-requests'],
      ]) {
        await page.goto(`${baseUrl}${link}`, { waitUntil: 'domcontentloaded' });
        await page.getByRole('heading', { level: 1 }).waitFor();
        assert.equal(path(page), own, link);
      }
      await page.goto('about:blank');
    }, { scenarioName: 'menu_requester' });
  });

  test('an admin has Search in the menu, and all seven items fit on a phone', { timeout: config.scenarioTimeoutMs }, async (t) => {
    if (unavailableReason) return t.skip(unavailableReason);

    await browserRuntime.runScenario(async ({ baseUrl, browserContext, page }) => {
      await installMetadataBrowserFixtures(browserContext);
      await bootstrapAdminThroughUi(page, { baseUrl });
      await page.setViewportSize({ height: 844, width: 390 });
      await page.goto(`${baseUrl}/app`, { waitUntil: 'domcontentloaded' });
      const menu = page.getByRole('navigation', { name: 'Mobile navigation' });
      await menu.getByRole('link', { exact: true, name: 'Search' }).click();
      await page.getByRole('heading', { level: 1, name: 'Search' }).waitFor();
      assert.deepEqual(await menuLabels(page), ['Home', 'Search', 'Discover', 'Missing Music', 'Downloader', 'Activity', 'Settings']);

      for (const width of [390, 360]) {
        await page.setViewportSize({ height: 844, width });
        const labels = await page.locator('.hx-bottom-nav-item-label').evaluateAll((elements) => elements.map((element) => ({
          cutOff: element.scrollWidth > element.clientWidth,
          text: element.textContent,
        })));
        assert.deepEqual(labels.filter(({ cutOff }) => cutOff), [], `${width} px wide`);
        assert.equal(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth), true);
      }
      await page.goto('about:blank');
    }, { scenarioName: 'menu_admin_phone' });
  });
});
