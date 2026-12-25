/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { createLibraryAlbumStatusService } from '../../src/server/library/library-album-status-service.js';
import { createLibraryMediaRequestFulfillmentService } from '../../src/server/library/library-media-request-fulfillment-service.js';

const album = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const localRelease = 'local-release-1';

function createRequest(overrides = {}) {
  return { createdAt: '2026-12-01T00:00:00.000Z', evidence: {}, existingMatch: { releaseId: localRelease }, id: 'request-1',
    linkedRequestId: null, requestKind: 'release', requestState: 'needs_fetch', ...overrides };
}

function createCandidate(status) {
  return { id: `candidate-${status}`, normalizedPayload: { discoveryScope: { metadataReleaseId: localRelease } }, status, updatedAt: '2026-12-02T00:00:00.000Z' };
}

/** Real progress rules, with only the database replaced. */
function createService(t, { candidates = [], inLibrary = [], requests = [] } = {}) {
  const listAlbumsInLibrary = t.mock.fn(async () => inLibrary);
  const listLatestAlbumRequests = t.mock.fn(async () => requests);
  const service = createLibraryAlbumStatusService({
    mediaRequestFulfillmentService: createLibraryMediaRequestFulfillmentService({
      listImportCandidatesByMetadataReleaseIds: async () => candidates,
    }),
    mediaRequestStore: { listLatestAlbumRequests },
    releaseAvailabilityStore: { listAlbumsInLibrary },
  });
  return { listAlbumsInLibrary, listLatestAlbumRequests, service };
}

for (const [name, setup, expected] of [
  ['nobody asked and it is not in the library', {}, {}],
  ['it is waiting', { request: {} }, { [album]: 'requested' }],
  ['it needs a person to look at it', { request: { requestState: 'needs_review' } }, { [album]: 'requested' }],
  ['its matches wait for a choice', { candidate: 'held', request: {} }, { [album]: 'requested' }],
  ['its download failed', { candidate: 'failed', request: {} }, { [album]: 'requested' }],
  ['it is downloading', { candidate: 'downloading', request: {} }, { [album]: 'downloading' }],
  ['it is being added to the library', { candidate: 'import_pending', request: {} }, { [album]: 'downloading' }],
  ['it was just delivered', { candidate: 'applied', request: {} }, { [album]: 'in_library' }],
  ['it was in the library once but is gone', { request: { requestState: 'already_exists' } }, {}],
  ['a complete edition is in the library', { inLibrary: [album] }, { [album]: 'in_library' }],
  ['it is in the library while another copy downloads', { candidate: 'downloading', inLibrary: [album], request: {} }, { [album]: 'in_library' }],
]) {
  test(`album status when ${name}`, async (t) => {
    const { service } = createService(t, {
      candidates: setup.candidate ? [createCandidate(setup.candidate)] : [],
      inLibrary: setup.inLibrary,
      requests: setup.request ? [{ releaseGroupMbid: album, request: createRequest(setup.request) }] : [],
    });
    assert.deepEqual(await service.buildAlbumStatuses({ appUserId: 'user-1', releaseGroupIds: [album, other] }), expected);
  });
}

test('album status looks up each valid ID once, for the viewer only', async (t) => {
  const { listAlbumsInLibrary, listLatestAlbumRequests, service } = createService(t);
  const upper = 'ABCDEF00-1111-4111-8111-111111111111';

  await service.buildAlbumStatuses({ appUserId: 'user-1', releaseGroupIds: [upper, upper.toLowerCase(), 'not-an-album', ` ${album} `, ''] });

  const releaseGroupMbids = [upper.toLowerCase(), album];
  assert.deepEqual(listAlbumsInLibrary.mock.calls[0].arguments, [{ releaseGroupMbids }]);
  assert.deepEqual(listLatestAlbumRequests.mock.calls[0].arguments, [{ releaseGroupMbids, requestedForUserId: 'user-1' }]);
});

test('album status asks the database nothing when there is nothing to look up', async (t) => {
  const { listAlbumsInLibrary, listLatestAlbumRequests, service } = createService(t);
  assert.deepEqual(await service.buildAlbumStatuses({ appUserId: 'user-1', releaseGroupIds: ['nope'] }), {});
  assert.equal(listAlbumsInLibrary.mock.callCount() + listLatestAlbumRequests.mock.callCount(), 0);
});

test('album status refuses more than 50 albums at once', async (t) => {
  const { service } = createService(t);
  const releaseGroupIds = Array.from({ length: 51 }, (_, index) => `11111111-1111-4111-8111-${String(index).padStart(12, '0')}`);
  await assert.rejects(() => service.buildAlbumStatuses({ appUserId: 'user-1', releaseGroupIds }), { code: 'validation_error', status: 400 });
  assert.deepEqual(await service.buildAlbumStatuses({ appUserId: 'user-1', releaseGroupIds: releaseGroupIds.slice(1) }), {});
});
