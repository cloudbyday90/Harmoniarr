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
import test from 'node:test';
import {
  describeAlbumStatus,
  describeRequestStatus,
  getComingSoonLabel,
  getRequestStatusCode,
  isComingSoon,
} from '../../src/client/lib/request-status.js';

// ---------------------------------------------------------------------------
// getRequestStatusCode and describeRequestStatus
// ---------------------------------------------------------------------------

function buildRequest(requestState, code, extra = {}) {
  return { requestKind: 'release', requestState, ...(code ? { fulfillmentStatus: { code } } : {}), ...extra };
}

for (const [requestState, codes, code, label, variant] of [
  ['cancelled', ['cancelled', 'downloading', null], 'cancelled', 'Cancelled', 'muted'],
  ['already_exists', ['already_available', 'failed', null], 'in_library', 'In library', 'success'],
  ['needs_fetch', ['fulfilled', 'already_available'], 'in_library', 'In library', 'success'],
  ['needs_fetch', ['downloading', 'import_pending'], 'downloading', 'Downloading', 'info'],
  ['needs_fetch', ['under_review', 'failed'], 'needs_help', 'Needs help', 'warning'],
  ['needs_review', ['under_review', null], 'needs_help', 'Needs help', 'warning'],
  ['failed', ['failed', null], 'needs_help', 'Needs help', 'warning'],
  ['needs_fetch', ['queued', null], 'requested', 'Requested', 'info'],
]) {
  test(`a ${requestState} request with ${codes.map((value) => value ?? 'no progress').join(', ')} says ${label}`, () => {
    for (const fulfillmentCode of codes) {
      const request = buildRequest(requestState, fulfillmentCode);
      assert.equal(getRequestStatusCode(request), code);
      assert.deepEqual(describeRequestStatus(request), { label, variant });
    }
  });
}

test('a request that waits for a decision still shows a download that is under way', () => {
  assert.equal(describeRequestStatus(buildRequest('needs_review', 'downloading')).label, 'Downloading');
});

test('a missing request is described as requested instead of breaking the page', () => {
  for (const request of [null, undefined, {}]) {
    assert.deepEqual(describeRequestStatus(request), { label: 'Requested', variant: 'info' });
  }
});

test('a pasted link keeps the label of its own steps', () => {
  const pastedLink = (code, label, requestState = 'needs_fetch') => ({
    fulfillmentStatus: { code, label }, requestKind: 'external_url', requestState,
  });

  assert.deepEqual(describeRequestStatus(pastedLink('under_review', 'Ready for review')), { label: 'Ready for review', variant: 'info' });
  assert.equal(getRequestStatusCode(pastedLink('under_review', 'Ready for review')), 'requested');
  assert.equal(getRequestStatusCode(pastedLink('under_review', 'Needs review', 'needs_review')), 'requested');
  assert.deepEqual(describeRequestStatus(pastedLink('failed', 'Link failed')), { label: 'Link failed', variant: 'warning' });
  assert.deepEqual(describeRequestStatus(pastedLink('cancelled', 'Cancelled', 'cancelled')), { label: 'Cancelled', variant: 'muted' });
  assert.equal(describeRequestStatus(pastedLink('queued')).label, 'Requested');
});

// ---------------------------------------------------------------------------
// describeAlbumStatus
// ---------------------------------------------------------------------------

test('album cards use the same words as My Requests', () => {
  assert.deepEqual(describeAlbumStatus('requested'), { label: 'Requested', variant: 'info' });
  assert.deepEqual(describeAlbumStatus('downloading'), { label: 'Downloading', variant: 'info' });
  assert.deepEqual(describeAlbumStatus('in_library'), { label: 'In library', variant: 'success' });
  for (const status of [null, undefined, '', 'mystery', 'toString']) assert.equal(describeAlbumStatus(status), null);
});

// ---------------------------------------------------------------------------
// isComingSoon
// ---------------------------------------------------------------------------

test('request-status isComingSoon returns true for a future YYYY-MM-DD expectedReleaseDate', () => {
  const request = { expectedReleaseDate: '2099-12-31' };
  assert.equal(isComingSoon(request), true);
});

test('request-status isComingSoon returns false for a past expectedReleaseDate', () => {
  const request = { expectedReleaseDate: '2000-01-01' };
  assert.equal(isComingSoon(request), false);
});

test('request-status isComingSoon returns false for a year-only expectedReleaseDate', () => {
  const request = { expectedReleaseDate: '2099' };
  assert.equal(isComingSoon(request), false);
});

test('request-status isComingSoon returns false when expectedReleaseDate is null', () => {
  const request = { expectedReleaseDate: null };
  assert.equal(isComingSoon(request), false);
});

test('request-status isComingSoon returns false when expectedReleaseDate is absent', () => {
  assert.equal(isComingSoon({}), false);
  assert.equal(isComingSoon(null), false);
});

// ---------------------------------------------------------------------------
// getComingSoonLabel
// ---------------------------------------------------------------------------

test('request-status getComingSoonLabel returns formatted month-year for a future date', () => {
  const request = { expectedReleaseDate: '2099-07-15' };
  const label = getComingSoonLabel(request);
  assert.equal(label, 'Coming July 2099');
});

test('request-status getComingSoonLabel returns null for a past date', () => {
  const request = { expectedReleaseDate: '2000-06-01' };
  assert.equal(getComingSoonLabel(request), null);
});

test('request-status getComingSoonLabel returns null when expectedReleaseDate is null', () => {
  assert.equal(getComingSoonLabel({ expectedReleaseDate: null }), null);
  assert.equal(getComingSoonLabel({}), null);
  assert.equal(getComingSoonLabel(null), null);
});
