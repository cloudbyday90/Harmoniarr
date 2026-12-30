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
  markBoardsTrackOverrideReviewNeededInMetadataBrowserFixture,
  setAlbumRequestersInMetadataBrowserFixture,
} from '../../testing/browser/metadata-browser-fixtures.js';
import { bootstrapAdminThroughUi } from '../../testing/browser/operator-browser-helpers.js';
import {
  assertFocusWithin,
  assertLocatorFocused,
  assertTabFocusContained,
  assertVisibleFocusOutline,
} from '../../testing/browser/keyboard-accessibility-helpers.js';
import { assertComputedColorContrast } from '../../testing/browser/color-contrast-helpers.js';
import { resolveIntegrationTestRuntimeConfig } from '../../testing/integration/runtime-config.js';

const integrationRuntimeConfig = resolveIntegrationTestRuntimeConfig();

function buildManualSelectionMissingMusicPayload({ includeRelease = false } = {}) {
  const releases = includeRelease ? [{
    artistName: 'Boards of Canada',
    evidence: {
      operatorSelection: {
        selectionOrigin: 'manual_edition',
        selectionSource: 'manual',
        selectionState: 'selected',
      },
    },
    expectedTrackCount: 4,
    id: 'wanted-mhtrtc',
    matchedTrackCount: 0,
    metadataArtistId: 'metadata-artist-boards',
    metadataReleaseGroupId: 'metadata-rg-mhtrtc',
    missingTrackCount: 4,
    quality: {
      code: 'accepted',
      profile: { code: 'lossless_archive' },
    },
    releaseGroupType: 'Album',
    releaseTitle: 'Music Has the Right to Children',
    status: {
      code: 'queued_for_search',
      detail: 'Harmoniarr will search when this release is due.',
      label: 'Waiting to search',
      tone: 'neutral',
    },
  }] : [];

  return {
    checkedAt: '2026-08-25T12:00:00.000Z',
    pagination: { limit: 100, offset: 0, total: releases.length },
    releases,
    summary: {
      counts: includeRelease ? { queued_for_search: 1 } : {},
      total: releases.length,
    },
  };
}

let browserRuntime;
let runtimeUnavailableReason = null;

async function openMusicHasTheRightToChildrenDialog({ baseUrl, page, pageErrors = [] }) {
  await page.goto(`${baseUrl}/app/artists/mb-artist-boards`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { exact: true, name: 'Boards of Canada' }).waitFor();
  await page.getByRole('heading', { exact: true, name: 'Albums' }).waitFor();

  const albumsList = page.getByRole('list', { name: /^albums$/iu });
  const albumCards = albumsList.locator('.hx-media-card__link-area');
  const releaseCard = albumsList.getByRole('button', {
    name: 'View details for Music Has the Right to Children',
  });
  await releaseCard.waitFor();
  await albumCards.nth(0).focus();
  await albumCards.nth(0).press('ArrowRight');
  await assertLocatorFocused(releaseCard, 'Release card should be focused before opening detail');
  await page.keyboard.press('Enter');

  const dialog = page.getByRole('dialog', { name: 'Music Has the Right to Children' });
  try {
    await dialog.waitFor();
  } catch (error) {
    assert.fail(`Release Detail dialog did not open. Page errors: ${pageErrors.join(' | ') || 'none'}. ${error.message}`);
  }
  return { dialog, releaseCard };
}

suite('Release Detail modal browser verification', () => {
  before(async () => {
    try {
      browserRuntime = await createBrowserSmokeRuntime({
        config: integrationRuntimeConfig,
      });
      runtimeUnavailableReason = null;
    } catch (error) {
      if (!isSkippableBrowserRuntimeError(error)) {
        throw error;
      }

      runtimeUnavailableReason = toBrowserRuntimeUnavailableReason(error);
    }
  }, {
    timeout: integrationRuntimeConfig.suiteSetupTimeoutMs,
  });

  after(async () => {
    await browserRuntime?.cleanup();
  }, {
    timeout: integrationRuntimeConfig.suiteTeardownTimeoutMs,
  });

  test('Release Detail modal contains focus, switches editions, and exposes operator track overrides', {
    timeout: integrationRuntimeConfig.scenarioTimeoutMs,
  }, async (t) => {
    if (runtimeUnavailableReason) {
      t.skip(runtimeUnavailableReason);
      return;
    }

    await browserRuntime.runScenario(async ({ baseUrl, browserContext, page }) => {
      const pageErrors = [];
      page.on('pageerror', (error) => {
        pageErrors.push(error.message);
      });

      await installMetadataBrowserFixtures(browserContext);
      await bootstrapAdminThroughUi(page, { baseUrl });
      await markBoardsOfCanadaAddedInMetadataBrowserFixture(page);
      await markBoardsTrackOverrideReviewNeededInMetadataBrowserFixture(page);

      await page.goto(`${baseUrl}/app/artists/mb-artist-boards`, { waitUntil: 'domcontentloaded' });
      await page.getByLabel('Albums selection filter').selectOption('track_review');
      const reviewCard = page.locator('.artist-detail-selection__review');
      await reviewCard.getByText('Track review', { exact: true }).waitFor();
      await reviewCard.getByText('1 track override needs review').waitFor();

      let { dialog, releaseCard } = await openMusicHasTheRightToChildrenDialog({ baseUrl, page, pageErrors });
      const closeButton = dialog.getByRole('button', { name: 'Close' });
      await assertLocatorFocused(closeButton, 'Release Detail should move initial focus to the close button');
      await assertVisibleFocusOutline(closeButton, 'Release Detail close button should have a visible focus ring');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      await assertLocatorFocused(releaseCard, 'Escape should restore focus to the release card that opened the modal');

      ({ dialog, releaseCard } = await openMusicHasTheRightToChildrenDialog({ baseUrl, page, pageErrors }));
      await dialog.getByText('Roygbiv').waitFor();
      const resolvedCover = dialog.locator('.rdm-artwork img');
      await resolvedCover.waitFor();
      assert.match(await resolvedCover.getAttribute('src'), /^data:image\/svg\+xml/u);
      const ownedRow = dialog.getByRole('listitem').filter({ has: page.getByText('Wildlife Analysis', { exact: true }) });
      const unmatchedRow = dialog.getByRole('listitem').filter({ has: page.getByText('An Eagle in Your Mind', { exact: true }) });
      assert.match(await ownedRow.ariaSnapshot(), /In library/u);
      assert.doesNotMatch(await ownedRow.ariaSnapshot(), /Not matched|[●○]/u);
      assert.match(await unmatchedRow.ariaSnapshot(), /Not matched in library/u);
      assert.doesNotMatch(await unmatchedRow.ariaSnapshot(), /[●○]/u);
      assert.equal(await ownedRow.locator('.rdm-track-owned').getAttribute('title'), 'In library');
      assert.equal(await unmatchedRow.locator('.rdm-track-owned').getAttribute('title'), 'Not matched in library');
      const previousTheme = await page.evaluate(() => globalThis.document.documentElement.getAttribute('data-theme'));
      async function checkContrast(locator, options) {
        const result = await assertComputedColorContrast(locator, options);
        t.diagnostic(`${options.label}: ${result.ratio.toFixed(2)}:1`);
      }
      for (const theme of ['light', 'dark']) {
        await page.evaluate((value) => globalThis.document.documentElement.setAttribute('data-theme', value), theme);
        for (const selector of ['.rdm-release-title', '.rdm-artist-name', '.rdm-meta-sep', '.rdm-track-title', '.rdm-track-duration', '.rdm-track-num']) {
          await checkContrast(dialog.locator(selector).first(), { label: `${theme} ${selector}` });
        }
        for (const [label, row] of [['owned', ownedRow], ['unmatched', unmatchedRow]]) {
          await checkContrast(row.locator('.rdm-track-owned'), { minimumRatio: 3, label: `${theme} ${label} indicator` });
        }
        await dialog.getByRole('button', { name: 'Close', exact: true }).focus();
        await assertVisibleFocusOutline(dialog.getByRole('button', { name: 'Close', exact: true }));
        await checkContrast(dialog.getByRole('button', { name: 'Close', exact: true }), {
          minimumRatio: 3, kind: 'outline', label: `${theme} close focus outline`,
        });
        const picker = dialog.getByRole('combobox', { name: 'Preview an edition', exact: true });
        await picker.focus();
        await assertVisibleFocusOutline(picker);
        await checkContrast(picker, { minimumRatio: 3, kind: 'outline', label: `${theme} edition focus outline` });
        await page.screenshot({ path: `.tmp/theme-modal-${theme}.png` });
        await ownedRow.scrollIntoViewIfNeeded();
        await page.screenshot({ path: `.tmp/theme-tracks-${theme}.png` });
      }
      await page.evaluate((value) => {
        if (value === null) globalThis.document.documentElement.removeAttribute('data-theme');
        else globalThis.document.documentElement.setAttribute('data-theme', value);
      }, previousTheme);

      await dialog.getByText('1 track override needs review before saving Artist Policy.').waitFor();
      await dialog.getByText('Needs review', { exact: true }).waitFor();
      await dialog.getByText('Saved override may need remapping after metadata changed.').waitFor();
      await dialog.getByRole('button', { name: 'Request', exact: true }).waitFor();
      await assertFocusWithin(dialog, 'Focus should start inside the modal dialog');
      await assertTabFocusContained(page, dialog, { steps: 8 });
      await assertTabFocusContained(page, dialog, { backwards: true, steps: 4 });

      const roygbivOverrideSelect = dialog.getByLabel('Desired state for Roygbiv');
      assert.equal(await roygbivOverrideSelect.inputValue(), 'suppressed');
      await dialog.getByRole('button', { name: 'Keep this track for Roygbiv' }).click();
      await dialog.getByText('Needs review', { exact: true }).waitFor({ state: 'hidden' });
      await dialog.getByText('1 track override needs review before saving Artist Policy.').waitFor({ state: 'hidden' });
      assert.equal(await roygbivOverrideSelect.inputValue(), 'suppressed');
      await page.keyboard.press('Tab');
      await assertFocusWithin(dialog, 'Tab after repair should re-enter the modal dialog');

      const editionPicker = dialog.getByRole('combobox', { name: 'Preview an edition', exact: true });
      await editionPicker.waitFor();
      assert.match(await editionPicker.locator('option:checked').innerText(), /GB/u);
      const usEditionValue = await editionPicker.getByRole('option', { name: /US/u }).getAttribute('value');
      await editionPicker.focus();
      await assertVisibleFocusOutline(editionPicker, 'Edition preview selector should have a visible focus ring');
      await editionPicker.selectOption(usEditionValue);
      await dialog.getByRole('button', { name: 'Preview edition', exact: true }).click();
      await dialog.getByText('Left Side Drive').waitFor();
      assert.match(await ownedRow.ariaSnapshot(), /Not matched in library/u);
      assert.equal(await ownedRow.locator('.rdm-track-owned').getAttribute('title'), 'Not matched in library');
      assert.equal(await ownedRow.evaluate((row) => row.classList.contains('is-owned')), false);
      assert.doesNotMatch(await ownedRow.ariaSnapshot(), /[●○]/u);
      await dialog.locator('.rdm-hero .rdm-meta-line').getByText('4 tracks', { exact: true }).waitFor();
      assert.equal(await editionPicker.inputValue(), usEditionValue);

      const editionActions = dialog.getByRole('button', { name: 'Edition actions' });
      await editionActions.click();
      await dialog.getByRole('button', { name: 'Set as Default Edition' }).waitFor();
      await assertFocusWithin(dialog, 'Opening edition actions should keep focus in the modal');

      const overrideSelect = dialog.getByLabel('Desired state for Left Side Drive');
      await overrideSelect.selectOption('desired');
      assert.equal(await overrideSelect.inputValue(), 'desired');
      await dialog.getByText('Track overrides are saved with Artist Policy.').waitFor();

      await dialog.getByRole('button', { name: 'Close' }).click();
      await dialog.waitFor({ state: 'hidden' });
      await assertLocatorFocused(releaseCard, 'Close should restore focus to the release card that opened the modal');

      await page.goto('about:blank', { waitUntil: 'load' });
    }, {
      scenarioName: 'release_detail_modal_browser_verification',
    });
  });

  test('repairing a track leaves focus where the person put it and moves it only when the used button is gone', {
    timeout: integrationRuntimeConfig.scenarioTimeoutMs,
  }, async (t) => {
    if (runtimeUnavailableReason) {
      t.skip(runtimeUnavailableReason);
      return;
    }

    await browserRuntime.runScenario(async ({ baseUrl, browserContext, page }) => {
      const pageErrors = [];
      page.on('pageerror', (error) => {
        pageErrors.push(error.message);
      });

      await installMetadataBrowserFixtures(browserContext);
      await bootstrapAdminThroughUi(page, { baseUrl });
      await markBoardsOfCanadaAddedInMetadataBrowserFixture(page);
      await markBoardsTrackOverrideReviewNeededInMetadataBrowserFixture(page);
      // Let every task and frame queued by the repair finish, so a delayed focus change cannot hide.
      const settle = () => page.evaluate(() => new Promise((resolve) => {
        globalThis.setTimeout(() => globalThis.requestAnimationFrame(() => globalThis.setTimeout(resolve, 0)), 0);
      }));

      for (const usesKeyboard of [false, true]) {
        await page.goto(`${baseUrl}/app/artists/mb-artist-boards`, { waitUntil: 'domcontentloaded' });
        const { dialog } = await openMusicHasTheRightToChildrenDialog({ baseUrl, page, pageErrors });
        const keepButton = dialog.getByRole('button', { name: 'Keep this track for Roygbiv' });
        const picker = dialog.getByRole('combobox', { name: 'Preview an edition', exact: true });
        await keepButton.waitFor();

        if (usesKeyboard) {
          await keepButton.focus();
          await page.keyboard.press('Enter');
        } else {
          await picker.focus();
          await keepButton.click();
        }
        await keepButton.waitFor({ state: 'detached' });
        await settle();

        if (usesKeyboard) {
          await assertLocatorFocused(dialog.getByRole('button', { name: 'Close', exact: true }), 'Focus should move to Close when the used button is gone');
        } else {
          await assertLocatorFocused(picker, 'Repairing a track should not take focus from the edition selector');
          await assertVisibleFocusOutline(picker, 'Edition preview selector should keep its visible focus ring');
        }
      }

      assert.deepEqual(pageErrors, []);
      await page.goto('about:blank', { waitUntil: 'load' });
    }, {
      scenarioName: 'release_detail_modal_repair_focus_browser_verification',
    });
  });
  test('Release Detail saves a manually selected edition without changing the global default', {
    timeout: integrationRuntimeConfig.scenarioTimeoutMs,
  }, async (t) => {
    if (runtimeUnavailableReason) {
      t.skip(runtimeUnavailableReason);
      return;
    }

    await browserRuntime.runScenario(async ({ baseUrl, browserContext, page }) => {
      let manualEditionSaved = false;
      await browserContext.route(/\/api\/v1\/acquisition\/releases(?:\?.*)?$/u, async (route) => {
        await route.fulfill({
          body: JSON.stringify(buildManualSelectionMissingMusicPayload({
            includeRelease: manualEditionSaved,
          })),
          contentType: 'application/json',
          status: 200,
        });
      });
      await installMetadataBrowserFixtures(browserContext);
      await bootstrapAdminThroughUi(page, { baseUrl });
      await markBoardsOfCanadaAddedInMetadataBrowserFixture(page);

      const { dialog } = await openMusicHasTheRightToChildrenDialog({ baseUrl, page });
      const editionPicker = dialog.getByRole('combobox', { name: 'Preview an edition', exact: true });
      const usEditionValue = await editionPicker.getByRole('option', { name: /US/u }).getAttribute('value');
      await editionPicker.selectOption(usEditionValue);
      await dialog.getByRole('button', { name: 'Preview edition', exact: true }).click();
      await dialog.getByText('Edition for this artist', { exact: true }).waitFor();
      await dialog.getByText('Country').waitFor();
      await dialog.locator('.rdm-edition-facts').getByText('US', { exact: true }).waitFor();

      const saveEdition = dialog.getByRole('button', { name: 'Save this edition' });
      await saveEdition.click();
      await dialog.getByText('Your selected edition', { exact: true }).waitFor();
      await dialog.getByRole('button', { name: 'Edition selected' }).waitFor();
      manualEditionSaved = true;
      await dialog.getByRole('button', { name: 'Close' }).click();
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.getByRole('heading', { exact: true, name: 'Boards of Canada' }).waitFor();
      await page.getByText('Edition selected', { exact: true }).waitFor();

      const missingMusicLink = page.getByRole('link', {
        name: 'Open Music Has the Right to Children in Missing Music',
      });
      await missingMusicLink.waitFor();
      assert.equal(await missingMusicLink.getAttribute('href'), '/app/missing/wanted-mhtrtc');

      await page.goto('about:blank', { waitUntil: 'load' });
    }, {
      scenarioName: 'release_detail_manual_edition_selection_browser_verification',
    });
  });
  test('closing a loading release dialog aborts its read and reopening ignores its late response', {
    timeout: integrationRuntimeConfig.scenarioTimeoutMs,
  }, async (t) => {
    if (runtimeUnavailableReason) { t.skip(runtimeUnavailableReason); return; }
    await browserRuntime.runScenario(async ({ baseUrl, browserContext, page }) => {
      await installMetadataBrowserFixtures(browserContext);
      await bootstrapAdminThroughUi(page, { baseUrl });
      await markBoardsOfCanadaAddedInMetadataBrowserFixture(page);
      await page.goto(`${baseUrl}/app/artists/mb-artist-boards`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('heading', { exact: true, name: 'Albums' }).waitFor();
      await page.evaluate(() => {
        const originalFetch = globalThis.fetch.bind(globalThis);
        let intercepted = false;
        globalThis.fetch = async (input, init) => {
          const url = typeof input === 'string' ? input : input.url;
          if (!intercepted && url.includes('/tracklist')) {
            intercepted = true;
            globalThis.__oldReleaseSignal = init?.signal;
            await new Promise((resolve) => { globalThis.__finishOldRelease = resolve; });
            return new Response(JSON.stringify({ release: { id: 'old', title: 'Obsolete response' }, media: [] }), {
              headers: { 'content-type': 'application/json' },
            });
          }
          return originalFetch(input, init);
        };
      });
      const card = page.getByRole('button', { name: 'View details for Music Has the Right to Children', exact: true });
      await card.click();
      const dialog = page.getByRole('dialog', { name: 'Music Has the Right to Children', exact: true });
      await page.waitForFunction(() => Boolean(globalThis.__finishOldRelease));
      const heading = dialog.getByRole('heading', { level: 2, name: 'Music Has the Right to Children', exact: true });
      await heading.waitFor();
      assert.equal(await dialog.getAttribute('aria-labelledby'), await heading.getAttribute('id'));
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      assert.equal(await page.evaluate(() => globalThis.__oldReleaseSignal?.aborted), true);
      await card.click();
      await dialog.getByRole('list', { name: 'Disc 1 tracklist', exact: true }).waitFor();
      await page.evaluate(() => globalThis.__finishOldRelease());
      await page.evaluate(() => new Promise((resolve) => { globalThis.requestAnimationFrame(resolve); }));
      assert.equal(await dialog.getByText('Obsolete response', { exact: true }).count(), 0);
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    }, { scenarioName: 'release_detail_close_reopen' });
  });

  test('Release Detail shows who asked for the album, with names only when the server sends them', {
    timeout: integrationRuntimeConfig.scenarioTimeoutMs,
  }, async (t) => {
    if (runtimeUnavailableReason) { t.skip(runtimeUnavailableReason); return; }
    await browserRuntime.runScenario(async ({ baseUrl, browserContext, page }) => {
      const requestState = { requestId: 'request-1', requestedAt: '2026-08-25T12:00:00.000Z', status: 'needs_fetch' };
      await installMetadataBrowserFixtures(browserContext);
      await bootstrapAdminThroughUi(page, { baseUrl });
      await markBoardsOfCanadaAddedInMetadataBrowserFixture(page);
      const reopen = async (nextAnswer) => {
        await setAlbumRequestersInMetadataBrowserFixture(page, nextAnswer);
        const { dialog } = await openMusicHasTheRightToChildrenDialog({ baseUrl, page });
        await dialog.getByRole('button', { exact: true, name: 'Request' }).waitFor();
        return dialog;
      };

      let dialog = await reopen({ requesters: ['alice', 'bob'], requestState });
      await dialog.getByText('You requested this', { exact: true }).waitFor();
      await dialog.getByText('Requested by alice, bob', { exact: true }).waitFor();
      for (const width of [1280, 390]) {
        await page.setViewportSize({ height: 800, width });
        assert.equal(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth), true, `No sideways scrolling at ${width}`);
      }
      await page.setViewportSize({ height: 720, width: 1280 });

      dialog = await reopen({ requestState });
      await dialog.getByText('You requested this', { exact: true }).waitFor();
      assert.equal(await dialog.getByText(/^Requested by/u).count(), 0);

      dialog = await reopen({ requesters: [] });
      assert.equal(await dialog.getByText(/^(?:You requested|Requested by)/u).count(), 0);
    }, { scenarioName: 'release_detail_requesters' });
  });

});
