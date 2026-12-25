/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <https://www.gnu.org/licenses/>.
 */

import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { after, before, suite, test } from 'node:test';
import {
  createBrowserSmokeRuntime,
  isSkippableBrowserRuntimeError,
  toBrowserRuntimeUnavailableReason,
} from '../../testing/browser/playwright-smoke-runtime.js';
import { bootstrapAdminThroughUi } from '../../testing/browser/operator-browser-helpers.js';
import { resolveIntegrationTestRuntimeConfig } from '../../testing/integration/runtime-config.js';

const integrationRuntimeConfig = resolveIntegrationTestRuntimeConfig();

function buildDecisionPayload({
  accountStatus = 'active',
  q = '',
  state = 'action',
} = {}) {
  return {
    checkedAt: '2026-08-26T16:30:00.000Z',
    decisions: [
      {
        decisionId: 'wanted-amber',
        expectedTrackCount: 10,
        matchedTrackCount: 0,
        release: {
          artistName: 'Autechre',
          releaseDate: '1994-11-07',
          releaseGroupType: 'Album',
          title: 'Amber',
        },
        requestedFor: {
          accountStatus: 'active',
          id: 'listener-1',
          username: 'Jamie',
        },
        status: {
          label: 'Choose a match',
          message: 'Harmoniarr found options that need a selection.',
          nextAction: 'review_matches',
          tone: 'warning',
        },
      },
    ],
    filters: {
      accountStatus,
      q,
      requestedForUserId: '',
      state,
    },
    page: {
      limit: 50,
      offset: 0,
      sourceLimitReached: false,
      total: 1,
    },
    scope: 'all',
    users: [
      { accountStatus: 'active', id: 'listener-1', username: 'Jamie' },
      { accountStatus: 'disabled', id: 'listener-2', username: 'Morgan' },
    ],
  };
}

async function installMissingMusicDecisionFixture(browserContext, requests) {
  await browserContext.route('**/api/v1/missing-music/decisions**', async (route) => {
    const requestUrl = new URL(route.request().url());
    const query = Object.fromEntries(requestUrl.searchParams.entries());
    requests.push(query);

    await route.fulfill({
      body: JSON.stringify({
        ok: true,
        ...buildDecisionPayload(query),
      }),
      contentType: 'application/json',
      status: 200,
    });
  });
}

let browserRuntime;
let runtimeUnavailableReason = null;

suite('Missing Music worklist browser acceptance', () => {
  before(async () => {
    try {
      browserRuntime = await createBrowserSmokeRuntime({ config: integrationRuntimeConfig });
      runtimeUnavailableReason = null;
    } catch (error) {
      if (!isSkippableBrowserRuntimeError(error)) {
        throw error;
      }

      runtimeUnavailableReason = toBrowserRuntimeUnavailableReason(error);
    }
  }, { timeout: integrationRuntimeConfig.suiteSetupTimeoutMs });

  after(async () => {
    await browserRuntime?.cleanup();
  }, { timeout: integrationRuntimeConfig.suiteTeardownTimeoutMs });

  test('groups understandable filters and names the affected user and next step', {
    timeout: integrationRuntimeConfig.scenarioTimeoutMs,
  }, async (t) => {
    if (runtimeUnavailableReason) {
      t.skip(runtimeUnavailableReason);
      return;
    }

    await browserRuntime.runScenario(async ({ baseUrl, browserContext, page }) => {
      const requests = [];
      await installMissingMusicDecisionFixture(browserContext, requests);
      await bootstrapAdminThroughUi(page, { baseUrl });

      await page.goto(`${baseUrl}/app/missing`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('heading', { exact: true, name: 'Missing Music' }).waitFor();

      const filters = page.getByRole('group', { name: 'Filter releases' });
      await filters.getByLabel('User').waitFor();
      await filters.getByLabel('Account status').waitFor();
      await filters.getByLabel('Work state').waitFor();
      await filters.getByLabel('Search releases').waitFor();

      const decisions = page.getByRole('list', { name: 'Missing Music release decisions' });
      await decisions.getByRole('heading', { name: 'Amber' }).waitFor();
      const firstDecision = decisions.getByRole('listitem').first();
      const facts = firstDecision.locator('dl');
      assert.equal(await facts.locator('dt').nth(0).textContent(), 'For');
      assert.equal(await facts.locator('dd').nth(0).textContent(), 'Jamie');
      assert.equal(
        await firstDecision.locator('.missing-music-worklist__next-step').textContent(),
        'Next step: Review matches',
      );
      const status = page.getByRole('status');
      assert.equal(
        (await status.textContent()).trim(),
        'Showing 1 release for all active accounts.',
      );
      assert.deepEqual(requests[0], {
        accountStatus: 'active',
        limit: '50',
        offset: '0',
        scope: 'all',
        state: 'action',
      });

      await filters.getByLabel('Account status').selectOption('disabled');
      await page.waitForFunction(() => (
        globalThis.document.querySelector('.missing-music-worklist__status')?.textContent?.trim()
        === 'Showing 1 release for disabled account history.'
      ));
      assert.deepEqual(requests.at(-1), {
        accountStatus: 'disabled',
        limit: '50',
        offset: '0',
        scope: 'all',
        state: 'action',
      });
    }, {
      scenarioName: 'missing_music_worklist_filters_and_next_step',
    });
  });

  test('opens with the list, and keeps the library summary closed below it', {
    timeout: integrationRuntimeConfig.scenarioTimeoutMs,
  }, async (t) => {
    if (runtimeUnavailableReason) {
      t.skip(runtimeUnavailableReason);
      return;
    }

    await browserRuntime.runScenario(async ({ baseUrl, browserContext, page }) => {
      let monitoredArtists = 3;
      let hasSummary = false;
      await installMissingMusicDecisionFixture(browserContext, []);
      const answer = (route, payload) => (hasSummary
        ? route.fulfill({ json: { ok: true, ...payload } })
        : route.fulfill({ json: { error: { message: 'The summary is not available.' } }, status: 503 }));
      await browserContext.route('**/api/v1/library/wanted-summary', (route) => answer(route, {
        lastReconciledAt: '2026-08-26T16:00:00.000Z',
        monitoredArtistCount: monitoredArtists,
        releaseCounts: { missing: 5, partial: 2, totalWanted: 7 },
        summary: { message: 'Seven releases are still wanted.', status: 'attention' },
      }));
      await browserContext.route('**/api/v1/library/reconciliation-summary', (route) => answer(route, {
        fileCounts: { observed: 40 },
        lastReconciledAt: '2026-08-26T16:00:00.000Z',
        releaseCounts: { complete: 9 },
        summary: { message: 'Done.', status: 'healthy' },
      }));
      await bootstrapAdminThroughUi(page, { baseUrl });

      const decisions = page.getByRole('list', { name: 'Missing Music release decisions' });
      const summary = page.locator('summary').filter({ hasText: 'Library summary' });
      const count = (label) => page.locator('.hx-stat-card')
        .filter({ has: page.locator('.hx-stat-label', { hasText: label }) }).locator('.hx-stat-value');

      await page.goto(`${baseUrl}/app/missing`, { waitUntil: 'domcontentloaded' });
      await decisions.waitFor();
      await page.getByText('No wanted data yet', { exact: true }).waitFor();
      const problem = page.getByText('The summary is not available.');
      assert.ok((await problem.boundingBox()).y < (await decisions.boundingBox()).y, 'A load error stays at the top');
      assert.equal(await summary.count(), 0, 'An empty summary has nothing to open');

      hasSummary = true;
      await page.reload({ waitUntil: 'domcontentloaded' });
      await decisions.waitFor();
      await summary.waitFor();
      assert.ok((await decisions.boundingBox()).y < (await summary.boundingBox()).y);
      assert.equal(await count('Monitored artists').isVisible(), false);
      assert.equal(await page.getByRole('heading', { name: 'Library coverage' }).count(), 0);
      assert.equal(await page.getByRole('heading', { name: 'Reconciliation' }).count(), 0);

      await summary.focus();
      await summary.press('Enter');
      await page.getByRole('heading', { name: 'Library coverage' }).waitFor();
      await page.getByRole('heading', { name: 'Reconciliation' }).waitFor();
      assert.deepEqual(
        await Promise.all(['Monitored artists', 'Selected releases', 'Not in library', 'Some tracks missing']
          .map((label) => count(label).textContent())),
        ['3', '7', '5', '2'],
      );

      monitoredArtists = 4;
      await page.locator('.hx-page-actions').getByRole('button', { exact: true, name: 'Refresh' }).click();
      await count('Monitored artists').filter({ hasText: '4' }).waitFor();

      await page.goto(`${baseUrl}/app/missing/wanted-amber`, { waitUntil: 'domcontentloaded' });
      await decisions.waitFor();
      const opened = page.locator('.missing-music-inspector');
      await opened.waitFor();
      assert.ok((await opened.boundingBox()).y < (await decisions.boundingBox()).y);
      assert.ok((await decisions.boundingBox()).y < (await summary.boundingBox()).y);
      await page.goto('about:blank');
    }, { scenarioName: 'missing_music_list_first' });
  });

  test('navigates sparse cursor pages by keyboard, retries failures, and resets filters', {
    timeout: integrationRuntimeConfig.scenarioTimeoutMs,
  }, async (t) => {
    if (runtimeUnavailableReason) { t.skip(runtimeUnavailableReason); return; }
    await browserRuntime.runScenario(async ({ baseUrl, browserContext, page }) => {
      const requests = [];
      let rejectSecondPage = false;
      await browserContext.route('**/api/v1/missing-music/decisions**', async (route) => {
        const query = Object.fromEntries(new URL(route.request().url()).searchParams);
        requests.push(query);
        if (rejectSecondPage && query.cursor === 'second') {
          rejectSecondPage = false;
          await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Could not load this page.' } }) });
          return;
        }
        const payload = buildDecisionPayload(query);
        const nextCursor = query.cursor === 'third' ? null : query.cursor === 'second' ? 'third' : 'second';
        if (query.cursor === 'second') payload.decisions = [];
        if (query.cursor === 'third') payload.decisions[0].release.title = 'Incunabula';
        payload.page = { total: null, limit: 50, hasMore: Boolean(nextCursor), nextCursor, scanLimitReached: query.cursor === 'second', scannedCount: 200 };
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ...payload }) });
      });
      await bootstrapAdminThroughUi(page, { baseUrl });
      await page.goto(`${baseUrl}/app/missing`, { waitUntil: 'domcontentloaded' });
      const navigation = page.getByRole('navigation', { name: 'Missing Music result pages' });
      const next = navigation.getByRole('button', { name: 'Next page', exact: true });
      await page.getByRole('heading', { name: /Amber/ }).waitFor();
      assert.equal(await navigation.getByRole('button', { name: 'Previous page' }).isDisabled(), true);
      await next.focus();
      await next.press('Enter');
      await page.getByRole('heading', { name: 'No matching releases on this page' }).waitFor();
      await page.waitForFunction(() => globalThis.document.activeElement?.textContent?.trim() === 'Release decisions');
      assert.match(await page.getByRole('status').textContent(), /Page 2: 0 releases.*More releases remain/);
      assert.equal(await next.isDisabled(), false);
      await next.focus();
      await next.press('Space');
      await page.getByRole('heading', { name: /Incunabula/ }).waitFor();
      assert.equal(await next.isDisabled(), true);
      await navigation.getByRole('button', { name: 'Previous page' }).click();
      await page.getByRole('heading', { name: 'No matching releases on this page' }).waitFor();
      assert.equal(requests.at(-1).cursor, 'second');
      await navigation.getByRole('button', { name: 'First page' }).click();
      await page.getByRole('heading', { name: /Amber/ }).waitFor();
      rejectSecondPage = true;
      await next.click();
      await page.getByRole('alert').filter({ hasText: 'Could not load this page.' }).waitFor();
      await page.waitForFunction(() => globalThis.document.activeElement?.textContent?.trim() === 'Next page');
      assert.match(await navigation.textContent(), /Page 1/);
      assert.equal(await page.getByRole('heading', { name: /Amber/ }).isVisible(), true);
      await next.click();
      await page.getByRole('heading', { name: 'No matching releases on this page' }).waitFor();
      await page.getByLabel('Work state', { exact: true }).selectOption('all');
      await page.getByRole('heading', { name: /Amber/ }).waitFor();
      assert.equal(requests.at(-1).cursor, undefined);
      assert.equal(requests.at(-1).state, 'all');
      assert.equal(await navigation.getByRole('button', { name: 'Previous page' }).isDisabled(), true);

      const screenshotDirectory = resolve('.tmp/missing-music-pagination');
      await mkdir(screenshotDirectory, { recursive: true });
      for (const width of [390, 800, 1280]) {
        await page.setViewportSize({ width, height: 1000 });
        for (const theme of ['light', 'dark']) {
          await page.evaluate((value) => globalThis.document.documentElement.setAttribute('data-theme', value), theme);
          await navigation.scrollIntoViewIfNeeded();
          await next.click({ trial: true });
          assert.equal(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth), true);
          if (width === 390) assert.ok((await next.boundingBox()).height >= 44);
          await page.screenshot({ path: resolve(screenshotDirectory, `pagination-${width}-${theme}.png`), fullPage: true, animations: 'disabled' });
        }
      }
    }, { scenarioName: 'missing_music_cursor_navigation' });
  });
});
