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
} from '../../testing/browser/metadata-browser-fixtures.js';
import { assertLocatorFocused } from '../../testing/browser/keyboard-accessibility-helpers.js';
import { bootstrapAdminThroughUi, logoutThroughUi } from '../../testing/browser/operator-browser-helpers.js';
import { createRequesterThroughApi, loginRequesterThroughUi } from '../../testing/browser/user-browser-helpers.js';
import { resolveIntegrationTestRuntimeConfig } from '../../testing/integration/runtime-config.js';

const config = resolveIntegrationTestRuntimeConfig();

suite('Search page', () => {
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

  const searchBox = (page) => page.getByLabel('Search for an artist or album', { exact: true });
  const searchButton = (page) => page.getByRole('button', { exact: true, name: 'Search' });
  const albumList = (page) => page.getByRole('list', { name: 'Album search results' });
  const albumCards = (page, title) => albumList(page).getByRole('button', { name: `View details for ${title}` });
  const words = (page) => new URL(page.url()).searchParams.get('q');

  test('a Plex user finds artists and albums from one box', { timeout: config.scenarioTimeoutMs }, async (t) => {
    if (unavailableReason) return t.skip(unavailableReason);

    await browserRuntime.runScenario(async ({ baseUrl, browserContext, page }) => {
      const pageErrors = [];
      page.on('pageerror', (error) => pageErrors.push(error.message));
      await installMetadataBrowserFixtures(browserContext);
      await bootstrapAdminThroughUi(page, { baseUrl });
      await createRequesterThroughApi(page, { password: 'RequesterPass123!', username: 'listener' });
      await logoutThroughUi(page);
      await loginRequesterThroughUi(page, {
        baseUrl,
        beforeReadyNavigation: markBoardsOfCanadaAddedInMetadataBrowserFixture,
        initialPassword: 'RequesterPass123!',
        readyPassword: 'RequesterReady123!',
        username: 'listener',
      });
      const soulseekRequests = [];
      page.on('request', (request) => {
        if (request.url().includes('/api/v1/slskd/')) soulseekRequests.push(request.url());
      });

      // A link with words in it searches at once.
      await page.goto(`${baseUrl}/app/search?q=the%20bends`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('heading', { exact: true, level: 1, name: 'Search' }).waitFor();
      await albumCards(page, 'The Bends').waitFor();
      assert.equal(await searchBox(page).inputValue(), 'the bends');
      assert.equal(await searchBox(page).getAttribute('placeholder'), 'e.g. Radiohead, The Bends');
      assert.equal(await albumCards(page, 'The Bends').count(), 1);
      await page.getByRole('heading', { exact: true, name: 'Artists' }).waitFor();
      await page.getByRole('heading', { exact: true, name: 'Albums' }).waitFor();
      assert.equal(await page.getByRole('list', { name: 'Artist search results' }).getByRole('listitem').count(), 1);
      assert.equal(await page.getByRole('tab').count(), 0);

      // The words go in the address, so Back returns to the earlier results.
      await searchBox(page).fill('  fixture electronic ');
      await searchBox(page).press('Enter');
      await albumCards(page, 'Amber').waitFor();
      assert.equal(words(page), 'fixture electronic');
      await page.goBack();
      await albumCards(page, 'The Bends').waitFor();
      assert.equal(await searchBox(page).inputValue(), 'the bends');
      assert.equal(await albumCards(page, 'Amber').count(), 0);

      // A slow search never replaces the newer one.
      await searchBox(page).fill('slow search');
      await searchBox(page).press('Enter');
      await page.getByText('Searching…', { exact: true }).waitFor();
      await searchBox(page).fill('fixture electronic');
      await searchBox(page).press('Enter');
      await albumCards(page, 'Amber').waitFor();
      await page.waitForTimeout(1_200);
      assert.equal(await albumList(page).getByRole('listitem').count(), 3);

      await searchBox(page).fill('nothing like this');
      await searchButton(page).click();
      await page.getByRole('heading', { exact: true, name: 'No results found' }).waitFor();
      await page.getByText('Check the spelling, or try just the artist or the album name.', { exact: true }).waitFor();

      // A long list of artists does not push the albums out of sight.
      const artistCards = page.getByRole('list', { name: 'Artist search results' }).getByRole('listitem');
      await searchBox(page).fill('many artists');
      await searchButton(page).click();
      await albumCards(page, 'The Bends').waitFor();
      assert.equal(await artistCards.count(), 5);
      await page.getByRole('button', { exact: true, name: 'Show all 7 artists' }).click();
      assert.equal(await artistCards.count(), 7);
      await page.getByRole('button', { exact: true, name: 'Show fewer artists' }).click();
      assert.equal(await artistCards.count(), 5);

      // One half of the search can fail without losing the other half.
      await searchBox(page).fill('albums unavailable once');
      await searchButton(page).click();
      const notice = page.getByRole('status').filter({ hasText: 'Some results could not be loaded.' });
      await notice.waitFor();
      await page.getByRole('list', { name: 'Artist search results' }).waitFor();
      assert.equal(await albumList(page).count(), 0);
      await notice.getByRole('button', { exact: true, name: 'Try again' }).click();
      await albumCards(page, 'Amber').waitFor();
      assert.equal(await notice.count(), 0);

      // An empty address shows the empty page again.
      await page.getByRole('link', { exact: true, name: 'Search' }).first().click();
      await page.waitForURL((url) => !url.searchParams.has('q'));
      assert.equal(await searchBox(page).inputValue(), '');
      assert.equal(await albumList(page).count(), 0);

      assert.deepEqual(soulseekRequests, []);
      assert.deepEqual(pageErrors, []);
      await page.goto('about:blank');
    }, { scenarioName: 'search_page_requester' });
  });

  test('an admin can also search Soulseek, and both searches keep their results', { timeout: config.scenarioTimeoutMs }, async (t) => {
    if (unavailableReason) return t.skip(unavailableReason);

    await browserRuntime.runScenario(async ({ baseUrl, browserContext, page }) => {
      await installMetadataBrowserFixtures(browserContext);
      await bootstrapAdminThroughUi(page, { baseUrl });
      const soulseekRequests = [];
      page.on('request', (request) => {
        if (request.url().includes('/api/v1/slskd/')) soulseekRequests.push(request.url());
      });

      await page.goto(`${baseUrl}/app/search?q=the%20bends`, { waitUntil: 'domcontentloaded' });
      await albumCards(page, 'The Bends').waitFor();
      const musicTab = page.getByRole('tab', { exact: true, name: 'Music' });
      const soulseekTab = page.getByRole('tab', { exact: true, name: 'Soulseek' });
      assert.equal(await musicTab.getAttribute('aria-selected'), 'true');
      assert.deepEqual(soulseekRequests, [], 'Soulseek is asked only when its tab is open');

      await musicTab.focus();
      await musicTab.press('ArrowRight');
      await page.getByRole('tabpanel', { name: 'Soulseek' }).waitFor();
      assert.equal(await soulseekTab.getAttribute('aria-selected'), 'true');
      await assertLocatorFocused(soulseekTab, 'Focus should follow the arrow keys to the open tab');
      assert.equal(await albumList(page).isVisible(), false);
      await page.getByLabel('Query', { exact: true }).fill('radiohead the bends');
      await page.getByRole('button', { name: 'Refresh status' }).waitFor();
      assert.ok(soulseekRequests.length > 0);

      await musicTab.click();
      await albumCards(page, 'The Bends').waitFor();
      await soulseekTab.click();
      assert.equal(await page.getByLabel('Query', { exact: true }).inputValue(), 'radiohead the bends');

      // Searching the same words from the top bar comes back to the music results.
      await page.keyboard.press('Control+k');
      const topBar = page.getByRole('dialog', { name: 'Global search' });
      await topBar.getByRole('combobox').fill('the bends');
      await topBar.getByRole('combobox').press('Enter');
      await topBar.waitFor({ state: 'hidden' });
      await albumCards(page, 'The Bends').waitFor();
      assert.equal(await musicTab.getAttribute('aria-selected'), 'true');
      await page.goto('about:blank');
    }, { scenarioName: 'search_page_admin' });
  });

  test('the top bar opens Search with the typed words', { timeout: config.scenarioTimeoutMs }, async (t) => {
    if (unavailableReason) return t.skip(unavailableReason);

    await browserRuntime.runScenario(async ({ baseUrl, browserContext, page }) => {
      await installMetadataBrowserFixtures(browserContext);
      await bootstrapAdminThroughUi(page, { baseUrl });
      await page.goto(`${baseUrl}/app/my-requests`, { waitUntil: 'domcontentloaded' });

      const topBar = page.getByRole('dialog', { name: 'Global search' });
      const typed = topBar.getByRole('combobox');
      const row = topBar.getByRole('option', { exact: true, name: 'Search all music for “the bends”' });
      async function type(text) {
        await page.getByRole('heading', { level: 1 }).waitFor();
        await page.keyboard.press('Control+k');
        await typed.fill(text);
      }

      await type('the bends');
      await row.click();
      await albumCards(page, 'The Bends').waitFor();
      assert.equal(words(page), 'the bends');

      await page.goto(`${baseUrl}/app/my-requests`, { waitUntil: 'domcontentloaded' });
      await type('fixture electronic');
      await typed.press('Enter');
      await albumCards(page, 'Amber').waitFor();
      assert.equal(words(page), 'fixture electronic');

      // The row can also be reached with the arrow keys and with Tab.
      await type('the bends');
      await topBar.getByText('No results for "the bends"').waitFor();
      await typed.press('ArrowDown');
      assert.equal(await row.getAttribute('aria-selected'), 'true');
      assert.equal(await typed.getAttribute('aria-activedescendant'), await row.getAttribute('id'));
      await typed.press('Tab');
      await row.press('Enter');
      await albumCards(page, 'The Bends').waitFor();
      await page.goto('about:blank');
    }, { scenarioName: 'search_page_top_bar' });
  });
});
