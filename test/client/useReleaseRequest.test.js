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
import { useReleaseRequest } from '../../src/client/composables/useReleaseRequest.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createToastDouble(t) {
  return {
    success: t.mock.fn(),
    error: t.mock.fn(),
    info: t.mock.fn(),
    warning: t.mock.fn(),
    dismiss: t.mock.fn(),
  };
}

function makeRelease(overrides = {}) {
  return {
    id: 'mbid-release-99',
    title: 'Test Album',
    artistCredit: 'Test Artist',
    date: '2024',
    ...overrides,
  };
}

function makeSubmitDouble({ throws } = {}) {
  return async () => {
    if (throws) throw throws;
    return { ok: true, mediaRequest: { id: 'req-1' } };
  };
}

// ---------------------------------------------------------------------------
// Happy path: successful request
// ---------------------------------------------------------------------------

test('useReleaseRequest requestRelease calls submitRequest with normalized payload', async (t) => {
  const submitRequest = t.mock.fn(makeSubmitDouble());
  const toast = createToastDouble(t);
  const { requestRelease } = useReleaseRequest({ submitRequest, toast });
  const release = makeRelease();

  await requestRelease(release);

  assert.equal(submitRequest.mock.callCount(), 1);
  const payload = submitRequest.mock.calls[0].arguments[0];
  assert.equal(payload.artistName, 'Test Artist');
  assert.equal(payload.releaseTitle, 'Test Album');
  assert.equal(payload.requestKind, 'release');
  assert.equal(payload.musicbrainzReleaseId, 'mbid-release-99');
});

test('useReleaseRequest requestRelease marks release as requested after success', async (t) => {
  const submitRequest = makeSubmitDouble();
  const toast = createToastDouble(t);
  const { isRequested, isRequesting, requestRelease } = useReleaseRequest({ submitRequest, toast });
  const release = makeRelease();

  await requestRelease(release);

  assert.equal(isRequested(release), true);
  assert.equal(isRequesting(release), false);
});

test('useReleaseRequest requestRelease returns { ok: true } on success', async (t) => {
  const toast = createToastDouble(t);
  const { requestRelease } = useReleaseRequest({ submitRequest: makeSubmitDouble(), toast });
  const result = await requestRelease(makeRelease());

  assert.equal(result.ok, true);
  assert.equal(result.skipped, undefined);
});

test('useReleaseRequest requestRelease shows success toast', async (t) => {
  const toast = createToastDouble(t);
  const { requestRelease } = useReleaseRequest({ submitRequest: makeSubmitDouble(), toast });

  await requestRelease(makeRelease({ title: 'Great Album', artistCredit: 'Great Artist' }));

  assert.equal(toast.success.mock.callCount(), 1);
  const msg = toast.success.mock.calls[0].arguments[0];
  assert.match(msg, /Great Album/);
  assert.match(msg, /Great Artist/);
});

// ---------------------------------------------------------------------------
// Failure path
// ---------------------------------------------------------------------------

test('useReleaseRequest requestRelease does not mark as requested on failure', async (t) => {
  const toast = createToastDouble(t);
  const { isRequested, isRequesting, requestRelease } = useReleaseRequest({
    submitRequest: makeSubmitDouble({ throws: new Error('network error') }),
    toast,
  });
  const release = makeRelease();

  const result = await requestRelease(release);

  assert.equal(result.ok, false);
  assert.equal(isRequested(release), false);
  assert.equal(isRequesting(release), false);
});

test('useReleaseRequest requestRelease removes requesting state on failure', async (t) => {
  const toast = createToastDouble(t);
  const { isRequesting, requestRelease } = useReleaseRequest({
    submitRequest: makeSubmitDouble({ throws: new Error('timeout') }),
    toast,
  });
  const release = makeRelease();

  await requestRelease(release);

  assert.equal(isRequesting(release), false);
});

test('useReleaseRequest requestRelease shows error toast on failure', async (t) => {
  const toast = createToastDouble(t);
  const { requestRelease } = useReleaseRequest({
    submitRequest: makeSubmitDouble({ throws: new Error('server error') }),
    toast,
  });

  await requestRelease(makeRelease());

  assert.equal(toast.error.mock.callCount(), 1);
});

test('useReleaseRequest requestRelease returns { ok: false, error } on failure', async (t) => {
  const toast = createToastDouble(t);
  const err = new Error('server error');
  const { requestRelease } = useReleaseRequest({
    submitRequest: makeSubmitDouble({ throws: err }),
    toast,
  });

  const result = await requestRelease(makeRelease());

  assert.equal(result.ok, false);
  assert.equal(result.error, err);
});

// ---------------------------------------------------------------------------
// Duplicate / double-click protection
// ---------------------------------------------------------------------------

test('useReleaseRequest requesting IDs expose pending self requests', async (t) => {
  let finish;
  const state = useReleaseRequest({ toast: createToastDouble(t), submitRequest: () => new Promise((resolve) => { finish = resolve; }) });
  const pending = state.requestRelease(makeRelease());
  assert.equal(state.requestingIds.value.has('release:mbid-release-99'), true);
  assert.equal(state.isRequesting('release:mbid-release-99'), true);
  assert.equal(state.isRequesting('release:other'), false);
  finish({});
  await pending;
  assert.equal(state.requestingIds.value.size, 0);
});

test('useReleaseRequest requestRelease skips when already in requested state', async (t) => {
  const submitRequest = t.mock.fn(makeSubmitDouble());
  const toast = createToastDouble(t);
  const { requestRelease } = useReleaseRequest({
    initialRequestedIds: ['release:mbid-release-99'],
    submitRequest,
    toast,
  });

  const result = await requestRelease(makeRelease());

  assert.equal(result.ok, true);
  assert.equal(result.skipped, true);
  assert.equal(result.reason, 'requested');
  assert.equal(submitRequest.mock.callCount(), 0);
});

test('useReleaseRequest double call while requesting sends only one API call', async (t) => {
  const submitRequest = t.mock.fn();
  let resolve;
  const pendingPromise = new Promise((r) => { resolve = r; });
  submitRequest.mock.mockImplementation(() => pendingPromise);

  const toast = createToastDouble(t);
  const { requestRelease } = useReleaseRequest({ submitRequest, toast });
  const release = makeRelease();

  const first = requestRelease(release);
  const second = requestRelease(release); // should be skipped

  resolve({ ok: true });

  const [firstResult, secondResult] = await Promise.all([first, second]);

  assert.equal(firstResult.ok, true);
  assert.equal(secondResult.ok, false);
  assert.equal(secondResult.skipped, true);
  assert.equal(secondResult.reason, 'requesting');
  assert.equal(submitRequest.mock.callCount(), 1);
});

// ---------------------------------------------------------------------------
// Missing required fields
// ---------------------------------------------------------------------------

test('useReleaseRequest requestRelease returns error for release with no artist name', async (t) => {
  const submitRequest = t.mock.fn(makeSubmitDouble());
  const toast = createToastDouble(t);
  const { requestRelease } = useReleaseRequest({ submitRequest, toast });

  const release = { title: 'Some Album' }; // no artist
  const result = await requestRelease(release);

  assert.equal(result.ok, false);
  assert.equal(submitRequest.mock.callCount(), 0);
});

test('useReleaseRequest requestRelease returns error for release with no title', async (t) => {
  const submitRequest = t.mock.fn(makeSubmitDouble());
  const toast = createToastDouble(t);
  const { requestRelease } = useReleaseRequest({ submitRequest, toast });

  const release = { artistCredit: 'Some Artist' }; // no title
  const result = await requestRelease(release);

  assert.equal(result.ok, false);
  assert.equal(submitRequest.mock.callCount(), 0);
});

// ---------------------------------------------------------------------------
// showToasts: false
// ---------------------------------------------------------------------------

test('useReleaseRequest does not call toast.success when showToasts is false', async (t) => {
  const toast = createToastDouble(t);
  const { requestRelease } = useReleaseRequest({
    submitRequest: makeSubmitDouble(),
    showToasts: false,
    toast,
  });

  await requestRelease(makeRelease());

  assert.equal(toast.success.mock.callCount(), 0);
});

test('useReleaseRequest does not call toast.error when showToasts is false', async (t) => {
  const toast = createToastDouble(t);
  const { requestRelease } = useReleaseRequest({
    submitRequest: makeSubmitDouble({ throws: new Error('boom') }),
    showToasts: false,
    toast,
  });

  await requestRelease(makeRelease());

  assert.equal(toast.error.mock.callCount(), 0);
});

// ---------------------------------------------------------------------------
// initialRequestedIds
// ---------------------------------------------------------------------------

test('useReleaseRequest initialRequestedIds pre-populates requestedIds', (t) => {
  const toast = createToastDouble(t);
  const { isRequested } = useReleaseRequest({
    initialRequestedIds: ['release:seed-1', 'release:seed-2'],
    toast,
  });

  assert.equal(isRequested('release:seed-1'), true);
  assert.equal(isRequested('release:seed-2'), true);
  assert.equal(isRequested('release:unknown'), false);
});

// ---------------------------------------------------------------------------
// canRequest helper
// ---------------------------------------------------------------------------

test('useReleaseRequest canRequest returns false for a release with no artist', (t) => {
  const toast = createToastDouble(t);
  const { canRequest } = useReleaseRequest({ toast });
  assert.equal(canRequest({ title: 'Album Only' }), false);
});

test('useReleaseRequest canRequest returns false for an already requested release', (t) => {
  const toast = createToastDouble(t);
  const release = makeRelease();
  const { canRequest } = useReleaseRequest({
    initialRequestedIds: ['release:mbid-release-99'],
    toast,
  });
  assert.equal(canRequest(release), false);
});

test('useReleaseRequest canRequest returns true for a valid, unseen release', (t) => {
  const toast = createToastDouble(t);
  const { canRequest } = useReleaseRequest({ toast });
  assert.equal(canRequest(makeRelease()), true);
});

// ---------------------------------------------------------------------------
// isRequesting / isRequested with key strings
// ---------------------------------------------------------------------------

test('useReleaseRequest isRequested accepts a key string directly', (t) => {
  const toast = createToastDouble(t);
  const { isRequested } = useReleaseRequest({
    initialRequestedIds: ['release:key-1'],
    toast,
  });
  assert.equal(isRequested('release:key-1'), true);
  assert.equal(isRequested('release:other'), false);
});

// ---------------------------------------------------------------------------
// requestedForUserId pass-through (multi-user attribution)
// ---------------------------------------------------------------------------

test('useReleaseRequest requestRelease includes requestedForUserId in payload when provided', async (t) => {
  const submitRequest = t.mock.fn(makeSubmitDouble());
  const toast = createToastDouble(t);
  const { requestRelease } = useReleaseRequest({ submitRequest, toast });
  const release = makeRelease();

  await requestRelease(release, { requestedForUserId: 'user-42' });

  assert.equal(submitRequest.mock.callCount(), 1);
  const payload = submitRequest.mock.calls[0].arguments[0];
  assert.equal(payload.requestedForUserId, 'user-42');
});

test('useReleaseRequest requestRelease omits requestedForUserId from payload when not provided', async (t) => {
  const submitRequest = t.mock.fn(makeSubmitDouble());
  const toast = createToastDouble(t);
  const { requestRelease } = useReleaseRequest({ submitRequest, toast });
  const release = makeRelease();

  await requestRelease(release);

  assert.equal(submitRequest.mock.callCount(), 1);
  const payload = submitRequest.mock.calls[0].arguments[0];
  assert.equal(Object.hasOwn(payload, 'requestedForUserId'), false);
});

test('useReleaseRequest requestRelease omits requestedForUserId when explicitly null', async (t) => {
  const submitRequest = t.mock.fn(makeSubmitDouble());
  const toast = createToastDouble(t);
  const { requestRelease } = useReleaseRequest({ submitRequest, toast });
  const release = makeRelease();

  await requestRelease(release, { requestedForUserId: null });

  assert.equal(submitRequest.mock.callCount(), 1);
  const payload = submitRequest.mock.calls[0].arguments[0];
  assert.equal(Object.hasOwn(payload, 'requestedForUserId'), false);
});

test('useReleaseRequest marks only the selected recipient requested', async (t) => {
  const state = useReleaseRequest({ submitRequest: makeSubmitDouble(), toast: createToastDouble(t) });
  const release = makeRelease();
  assert.equal((await state.requestRelease(release, { requestedForUserId: 'user-42' })).ok, true);
  assert.equal(state.isRequested(release, { requestedForUserId: 'user-42' }), true);
  assert.equal(state.isRequested(release), false);
  assert.equal(state.requestedIds.value.size, 0);
});

test('useReleaseRequest requestRelease shows info toast when response indicates linked request', async (t) => {
  const submitRequest = t.mock.fn(async () => ({
    ok: true,
    mediaRequest: { id: 'req-linked', linked: true },
  }));
  const toast = createToastDouble(t);
  const { requestRelease } = useReleaseRequest({ submitRequest, toast });

  await requestRelease(makeRelease({ title: 'Discovery', artistCredit: 'Daft Punk' }));

  assert.equal(toast.info.mock.callCount(), 1);
  assert.equal(toast.success.mock.callCount(), 0);
  assert.match(toast.info.mock.calls[0].arguments[0], /already requested/);
});

test('useReleaseRequest requestRelease shows success toast when response is not linked', async (t) => {
  const submitRequest = t.mock.fn(async () => ({
    ok: true,
    mediaRequest: { id: 'req-normal', linked: false },
  }));
  const toast = createToastDouble(t);
  const { requestRelease } = useReleaseRequest({ submitRequest, toast });

  await requestRelease(makeRelease({ title: 'Discovery', artistCredit: 'Daft Punk' }));

  assert.equal(toast.success.mock.callCount(), 1);
  assert.equal(toast.info.mock.callCount(), 0);
});

test('useReleaseRequest requestRelease handles legacy response format without linked field', async (t) => {
  const submitRequest = t.mock.fn(async () => ({ ok: true }));
  const toast = createToastDouble(t);
  const { requestRelease } = useReleaseRequest({ submitRequest, toast });

  await requestRelease(makeRelease({ title: 'Discovery', artistCredit: 'Daft Punk' }));

  assert.equal(toast.success.mock.callCount(), 1);
  assert.equal(toast.info.mock.callCount(), 0);
});


test('recipient requests are independent, including concurrent work and retry', async (t) => {
  const pending = new Map();
  const submitRequest = t.mock.fn((payload) => new Promise((resolve, reject) => {
    pending.set(payload.requestedForUserId, { resolve, reject });
  }));
  const state = useReleaseRequest({ submitRequest, toast: createToastDouble(t), getCurrentUserId: () => 'admin' });
  const release = makeRelease();
  const a = { requestedForUserId: 'A' };
  const b = { requestedForUserId: 'B' };
  const workA = state.requestRelease(release, a);
  const workB = state.requestRelease(release, b);
  assert.equal(submitRequest.mock.callCount(), 2);
  assert.equal((await state.requestRelease(release, a)).reason, 'requesting');
  assert.equal(state.canRequest(release, b), false);
  pending.get('A').resolve({});
  await workA;
  assert.equal(state.isRequested(release, a), true);
  assert.equal(state.isRequested(release, b), false);
  assert.equal(state.isRequesting(release, b), true);
  pending.get('B').reject(new Error('temporary failure'));
  await workB;
  assert.equal(state.canRequest(release, b), true);
  const retry = state.requestRelease(release, b);
  pending.get('B').resolve({});
  await retry;
  assert.equal(state.isRequested(release, b), true);
  assert.equal((await state.requestRelease(release, a)).reason, 'requested');
  assert.equal(submitRequest.mock.callCount(), 3);
});

test('sequential requests for two recipients submit twice', async (t) => {
  const submitRequest = t.mock.fn(async () => ({}));
  const state = useReleaseRequest({ submitRequest, toast: createToastDouble(t) });
  for (const requestedForUserId of ['A', 'B']) {
    assert.deepEqual(await state.requestRelease(makeRelease(), { requestedForUserId }), { ok: true });
  }
  assert.deepEqual(submitRequest.mock.calls.map((call) => call.arguments[0].requestedForUserId), ['A', 'B']);
});

test('implicit self and explicit self share duplicate protection and initial state', async (t) => {
  const submitRequest = t.mock.fn(async () => ({}));
  const state = useReleaseRequest({ submitRequest, toast: createToastDouble(t), getCurrentUserId: () => 'admin',
    initialRequestedIds: ['release:seed'] });
  assert.equal(state.isRequested('release:seed', { requestedForUserId: 'admin' }), true);
  assert.equal(state.isRequested('release:seed', { requestedForUserId: 'other' }), false);
  await state.requestRelease(makeRelease());
  assert.equal((await state.requestRelease(makeRelease(), { requestedForUserId: 'admin' })).reason, 'requested');
  assert.equal(submitRequest.mock.callCount(), 1);
});

test('late completions stay with the captured actor and recipient', async (t) => {
  let actor = 'admin-A';
  let finish;
  const toast = createToastDouble(t);
  const state = useReleaseRequest({ getCurrentUserId: () => actor, toast,
    submitRequest: () => new Promise((resolve) => { finish = resolve; }) });
  const options = { requestedForUserId: 'recipient-A' };
  const work = state.requestRelease(makeRelease(), options);
  options.requestedForUserId = 'recipient-B';
  actor = 'admin-B';
  finish({});
  await work;
  assert.equal(state.isRequested(makeRelease(), { requestedForUserId: 'recipient-A' }), false);
  assert.equal(toast.success.mock.callCount(), 0);
  actor = 'admin-A';
  assert.equal(state.isRequested(makeRelease(), { requestedForUserId: 'recipient-A' }), true);
  assert.equal(state.isRequested(makeRelease(), options), false);
});

test('invalid recipient cannot silently become a self request', async (t) => {
  const submitRequest = t.mock.fn(async () => ({}));
  const state = useReleaseRequest({ submitRequest, toast: createToastDouble(t) });
  for (const requestedForUserId of ['', '  ', 42, {}]) {
    assert.equal((await state.requestRelease(makeRelease(), { requestedForUserId })).ok, false);
  }
  assert.equal(submitRequest.mock.callCount(), 0);
});

test('useReleaseRequest explains a request that did not join the queue', async (t) => {
  const saved = { id: 'req-1', artistName: 'Test Artist', releaseTitle: 'Test Album', requestState: 'needs_fetch' };
  for (const [overrides, expected] of [
    [{ alreadyRequested: true }, 'Test Album by Test Artist is already in your requests.'],
    [{ requestState: 'already_exists' }, 'Test Album by Test Artist is already in the library.'],
    [{ requestState: 'needs_review' }, 'Test Album by Test Artist was saved, but it did not match an album. Search for it and pick the album to start the download.'],
  ]) {
    const toast = createToastDouble(t);
    const { requestRelease } = useReleaseRequest({ submitRequest: async () => ({ mediaRequest: { ...saved, ...overrides } }), toast });
    assert.deepEqual(await requestRelease(makeRelease()), { ok: true });
    assert.deepEqual(toast.info.mock.calls.map((call) => call.arguments), [[expected]]);
    assert.equal(toast.success.mock.callCount(), 0);
  }
});
