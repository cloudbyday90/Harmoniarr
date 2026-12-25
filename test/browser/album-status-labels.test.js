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
  setAlbumStatusLookupFailing,
  setMetadataMediaRequestProgress,
} from '../../testing/browser/metadata-browser-fixtures.js';
import { bootstrapAdminThroughUi, logoutThroughUi } from '../../testing/browser/operator-browser-helpers.js';
import {
  openGeogaddiReleaseDetail,
  openRequestConfirmationFromCard,
} from '../../testing/browser/request-action-browser-helpers.js';
import { createRequesterThroughApi, loginRequesterThroughUi } from '../../testing/browser/user-browser-helpers.js';
import { resolveIntegrationTestRuntimeConfig } from '../../testing/integration/runtime-config.js';

const config = resolveIntegrationTestRuntimeConfig();
const artistPath = '/app/artists/mb-artist-boards';

suite('Album status labels', () => {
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

  async function openAlbums(page, baseUrl) {
    await page.goto(`${baseUrl}${artistPath}`, { waitUntil: 'domcontentloaded' });
    const albums = page.getByRole('list', { name: /^albums$/iu });
    await albums.getByRole('button', { name: 'View details for Geogaddi' }).waitFor();
    return { albums, geogaddi: albums.getByRole('listitem').filter({ hasText: 'Geogaddi' }) };
  }

  test('a Plex user sees one true label for an album on every page', { timeout: config.scenarioTimeoutMs }, async (t) => {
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
      await page.clock.install();

      let { albums, geogaddi } = await openAlbums(page, baseUrl);
      const dialog = await openRequestConfirmationFromCard(page, albums, 'Geogaddi');
      await dialog.getByRole('button', { name: 'Confirm request' }).press('Enter');
      await geogaddi.getByLabel('Status: Requested').waitFor();
      assert.equal(await geogaddi.getByRole('button', { name: 'Request Geogaddi' }).count(), 0);

      ({ geogaddi } = await openAlbums(page, baseUrl));
      await geogaddi.getByLabel('Status: Requested').waitFor();

      const [{ id: requestId }] = (await readMetadataBrowserFixtureState(page)).mediaRequests;
      await setMetadataMediaRequestProgress(page, requestId, 'downloading');
      await page.clock.fastForward(30_001);
      await geogaddi.getByLabel('Status: Downloading').waitFor();

      await page.goto(`${baseUrl}/app/my-requests`, { waitUntil: 'domcontentloaded' });
      const requests = page.getByRole('list', { name: 'Your requests' });
      await requests.getByLabel('Status: Downloading').waitFor();
      await setMetadataMediaRequestProgress(page, requestId, 'fulfilled');
      await page.clock.fastForward(15_001);
      await requests.getByLabel('Status: In library').waitFor();

      ({ geogaddi } = await openAlbums(page, baseUrl));
      await geogaddi.getByLabel('Status: In library').waitFor();
      await geogaddi.getByRole('button', { name: 'View details for Geogaddi' }).click();
      const detail = page.getByRole('dialog', { exact: true, name: 'Geogaddi' });
      await detail.getByLabel('Status: In library').waitFor();
      assert.equal(await detail.getByRole('button', { exact: true, name: 'Request' }).count(), 0);

      await setAlbumStatusLookupFailing(page, true);
      ({ albums, geogaddi } = await openAlbums(page, baseUrl));
      assert.equal(await geogaddi.getByRole('button', { name: 'Request Geogaddi' }).isEnabled(), true);
      assert.equal(await albums.getByLabel(/^Status: /u).count(), 0);
      assert.equal(await page.getByRole('alert').count(), 0);

      assert.deepEqual(pageErrors, []);
      await page.goto('about:blank');
    }, { scenarioName: 'album_status_labels_requester' });
  });

  test('an owner who already asked can still ask for someone else', { timeout: config.scenarioTimeoutMs }, async (t) => {
    if (unavailableReason) return t.skip(unavailableReason);

    await browserRuntime.runScenario(async ({ baseUrl, browserContext, page }) => {
      await installMetadataBrowserFixtures(browserContext);
      await bootstrapAdminThroughUi(page, { baseUrl });
      await markBoardsOfCanadaAddedInMetadataBrowserFixture(page);

      const { dialog } = await openGeogaddiReleaseDetail(page, baseUrl);
      await dialog.getByRole('button', { exact: true, name: 'Request' }).click();
      await dialog.waitFor({ state: 'hidden' });

      const { geogaddi } = await openAlbums(page, baseUrl);
      await geogaddi.getByLabel('Status: Requested').waitFor();
      await geogaddi.getByLabel(/^Selection state for Geogaddi/u).waitFor();

      const reopened = (await openGeogaddiReleaseDetail(page, baseUrl)).dialog;
      await reopened.getByLabel('Status: Requested').waitFor();
      assert.equal(await reopened.getByRole('button', { exact: true, name: 'Request' }).count(), 0);
      await reopened.getByLabel('For', { exact: true }).selectOption('fixture-listener-user');
      await reopened.getByRole('button', { exact: true, name: 'Request' }).click();
      await reopened.waitFor({ state: 'hidden' });

      const { mediaRequests } = await readMetadataBrowserFixtureState(page);
      assert.deepEqual(mediaRequests.map((request) => request.requestedForUserId), [null, 'fixture-listener-user']);
      await page.goto('about:blank');
    }, { scenarioName: 'album_status_labels_owner' });
  });
});
