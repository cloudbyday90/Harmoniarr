import assert from 'node:assert/strict';
import test from 'node:test';
import { createApiError } from '../../src/server/auth.js';
import { createLibraryMediaRequestFulfillmentService } from '../../src/server/library/library-media-request-fulfillment-service.js';
import { createLibraryMediaRequestNotificationService } from '../../src/server/library/library-media-request-notification-service.js';
import { createLibraryMediaRequestService as createRealLibraryMediaRequestService } from '../../src/server/library/library-media-request-service.js';

const requestTransactionClient = Object.freeze({ transactionScope: 'media-request-service-test', query: async () => ({ rows: [] }) });

function createLibraryMediaRequestService(options) {
  return createRealLibraryMediaRequestService({
    withRequestTransaction: async (work) => work(requestTransactionClient),
    activityEventStore: { insertActivityEvent: async () => {} },
    getAppUserById: async ({ userId }) => ({ id: userId, isDisabled: false }),
    ...options,
    metadataSearchService: { searchReleasesByArtistAndTitle: async () => ({ results: [] }), ...options.metadataSearchService },
    mediaRequestStore: { lockMediaRequest: async () => {}, lockFanOutChildren: async () => [], ...options.mediaRequestStore },
  });
}

const askedEditionId = '22222222-2222-4222-8222-222222222222';
const sharedEditionId = '33333333-3333-4333-8333-333333333333';

function createAlbumFixture({ edition = {}, existing = [], payload = {} } = {}) {
  const created = [];
  const calls = [];
  const service = createLibraryMediaRequestService({
    mediaRequestStore: {
      createMediaRequest: async (request) => { created.push(request); return { ...request, id: 'request-new', requestedForUser: { id: request.requestedForUserId } }; },
      findActiveDuplicateRequest: async () => { assert.fail('exact albums are compared by album, not by text'); },
      getMediaRequestById: async ({ mediaRequestId }) => ({ id: mediaRequestId, requestState: 'needs_fetch' }),
      repairMediaRequest: async (repair) => { calls.push({ kind: 'repair', repair }); },
    },
    releaseResolver: { resolveRelease: async (input) => {
      calls.push({ kind: 'resolve', input });
      return { evidence: { localReleaseMatchStrategy: 'musicbrainz_release_id', requestedMusicbrainzReleaseId: askedEditionId },
        release: { metadataReleaseGroupId: 'album-1', metadataReleaseId: 'asked-edition', musicbrainzReleaseId: askedEditionId } };
    } },
    requestOverlapStore: {
      lockAlbum: async ({ metadataReleaseGroupId, queryable }) => {
        assert.equal(queryable, requestTransactionClient);
        calls.push({ kind: 'lock', metadataReleaseGroupId });
      },
      resolveEdition: async (input) => { calls.push({ kind: 'edition' }); return { linkedRequestId: null, metadataReleaseId: input.metadataReleaseId,
        musicbrainzReleaseId: askedEditionId, reason: 'requested', requestState: 'needs_fetch', ...edition }; },
      listOwnRequests: async (input) => { calls.push({ kind: 'own', input }); return existing; },
      releaseFinishedLinks: async (input) => { calls.push({ kind: 'release-links', input }); },
    },
    onSearchNeededFn: () => { calls.push({ kind: 'search' }); throw new Error('a failed start never fails a saved request'); },
    recordActivityEventFn: () => { calls.push({ kind: 'activity' }); },
    recordAuditEventFn: async (event) => { calls.push({ kind: 'audit', event }); },
  });
  const submit = () => service.createMediaRequest({ actorUserId: 'user-B',
    payload: { artistName: 'Daft Punk', releaseTitle: 'Discovery', requestKind: 'release', musicbrainzReleaseId: askedEditionId, releaseGroupId: 'album', ...payload } });
  return { calls, created, submit };
}

test('an album request passes its IDs to the resolver, then locks the album before comparing requests', async () => {
  const fixture = createAlbumFixture();
  const request = await fixture.submit();
  assert.equal(fixture.calls[0].input.musicbrainzReleaseId, askedEditionId);
  assert.equal(fixture.calls[0].input.releaseGroupId, 'album');
  assert.deepEqual(fixture.calls.slice(0, 4).map(({ kind }) => kind), ['resolve', 'lock', 'edition', 'own']);
  assert.equal(fixture.calls[1].metadataReleaseGroupId, 'album-1');
  assert.equal(fixture.created[0].matchedMetadataReleaseId, 'asked-edition');
  assert.equal(fixture.created[0].musicbrainzReleaseId, askedEditionId);
  assert.equal(fixture.created[0].requestState, 'needs_fetch');
  assert.equal(request.linked, false);
  assert.equal(Object.hasOwn(request, 'alreadyRequested'), false);
  assert.equal(fixture.calls.filter(({ kind }) => kind === 'search').length, 1);
});

test('an album request joins the edition someone already asked for and remembers what was asked', async () => {
  const fixture = createAlbumFixture({ edition: { linkedRequestId: 'request-primary', metadataReleaseId: 'shared-edition',
    musicbrainzReleaseId: sharedEditionId, reason: 'active_request' } });
  const request = await fixture.submit();
  assert.equal(request.linked, true);
  assert.equal(fixture.created[0].linkedRequestId, 'request-primary');
  assert.equal(fixture.created[0].matchedMetadataReleaseId, 'shared-edition');
  assert.equal(fixture.created[0].musicbrainzReleaseId, sharedEditionId);
  assert.equal(fixture.created[0].evidence.requestedMusicbrainzReleaseId, askedEditionId);
  assert.equal(fixture.created[0].evidence.dedupLinkedToRequestId, 'request-primary');
  assert.equal(fixture.created[0].evidence.dedupMatchMethod, 'musicbrainz_release_group_id');
  assert.deepEqual(fixture.calls.find(({ kind }) => kind === 'release-links').input.targetUserIds, ['user-B']);
  const audit = fixture.calls.find(({ kind }) => kind === 'audit').event;
  assert.equal(audit.details.linkedToRequestId, 'request-primary');
});

test('an album already in the library is saved as existing without a link', async () => {
  const fixture = createAlbumFixture({ edition: { metadataReleaseId: 'owned-edition', reason: 'library', requestState: 'already_exists' } });
  const request = await fixture.submit();
  assert.equal(fixture.created[0].requestState, 'already_exists');
  assert.equal(fixture.created[0].matchedMetadataReleaseId, 'owned-edition');
  assert.equal(request.linked, false);
  assert.equal(fixture.calls.some(({ kind }) => kind === 'search'), false);
});

test('asking again returns the existing request without saving or announcing anything', async () => {
  const fixture = createAlbumFixture({ existing: [{ attached: true, id: 'request-old', requestState: 'needs_fetch', requestedForUserId: 'user-B' }] });
  const request = await fixture.submit();
  assert.equal(request.id, 'request-old');
  assert.equal(request.alreadyRequested, true);
  assert.equal(request.linked, false);
  assert.equal(fixture.created.length, 0);
  assert.equal(fixture.calls.some(({ kind }) => ['activity', 'audit', 'repair', 'search'].includes(kind)), false);
});

test('asking again repairs an existing request only when it cannot move', async () => {
  const own = (requestState, attached) => [{ attached, id: 'request-old', requestState, requestedForUserId: 'user-B' }];
  const inLibrary = { reason: 'library', requestState: 'already_exists' };
  for (const [existing, edition, repaired] of [
    [own('needs_fetch', false), {}, true],
    [own('needs_review', false), inLibrary, true],
    [own('already_exists', true), {}, true],
    [own('already_exists', true), inLibrary, false],
    [own('needs_fetch', true), inLibrary, true],
    [own('needs_fetch', true), {}, false],
  ]) {
    const fixture = createAlbumFixture({ edition, existing });
    await fixture.submit();
    const repairs = fixture.calls.filter(({ kind }) => kind === 'repair');
    assert.equal(repairs.length, repaired ? 1 : 0);
    assert.equal(fixture.calls.some(({ kind }) => kind === 'search'), repaired && edition.requestState !== 'already_exists');
    if (repaired) {
      assert.equal(repairs[0].repair.mediaRequestId, 'request-old');
      assert.equal(repairs[0].repair.matchedMetadataReleaseId, 'asked-edition');
      assert.equal(repairs[0].repair.requestState, edition.requestState ?? 'needs_fetch');
      assert.ok(Date.parse(repairs[0].repair.evidencePatch.repairedAt));
      assert.equal(fixture.calls.find(({ kind }) => kind === 'audit').event.eventType, 'media_request_repaired');
    }
  }
});

test('a request with no exact album match needs review instead of pretending to search', async () => {
  const created = [];
  const service = createLibraryMediaRequestService({
    mediaRequestStore: {
      createMediaRequest: async (request) => { created.push(request); return { ...request, id: 'request-review', requestedForUser: { id: 'user-1' } }; },
      findActiveDuplicateRequest: async () => null,
    },
    metadataSearchService: { searchReleasesByArtistAndTitle: async () => ({ results: [{ id: 'kind', artistName: 'Miles Davis', title: 'Kind of Blue', releaseGroupId: 'g', source: {} }] }) },
    recordAuditEventFn: async () => {},
  });
  for (const payload of [{ requestKind: 'release', releaseTitle: 'Blue' }, { requestKind: 'track', trackTitle: 'So What' }]) {
    await service.createMediaRequest({ actorUserId: 'user-1', payload: { artistName: 'Miles Davis', ...payload } });
  }
  assert.deepEqual(created.map(({ requestState }) => requestState), ['needs_review', 'needs_review']);
  assert.ok(created.every(({ matchedMetadataReleaseId }) => matchedMetadataReleaseId === null));
});

test('a song typed into the form is not fetched when the library already has it', async () => {
  for (const [inLibrary, requestState] of [[true, 'already_exists'], [false, 'needs_fetch']]) {
    const created = []; const asked = []; let searches = 0;
    const service = createLibraryMediaRequestService({
      mediaRequestStore: {
        createMediaRequest: async (request) => { created.push(request); return { ...request, id: 'request-song', requestedForUser: { id: 'user-1' } }; },
        findActiveDuplicateRequest: async () => null,
      },
      releaseResolver: { resolveRelease: async () => ({ evidence: {}, release: { metadataReleaseGroupId: 'album-1', metadataReleaseId: 'edition-1', musicbrainzReleaseId: askedEditionId } }) },
      releaseAvailabilityStore: { getReleaseAvailability: async () => ({ reconciliationStatus: 'partial' }) },
      songPresenceStore: { hasSongTitle: async (input) => { asked.push(input); return inLibrary; } },
      onSearchNeededFn: () => { searches += 1; },
      recordAuditEventFn: async () => {},
    });
    await service.createMediaRequest({ actorUserId: 'user-1', payload: { artistName: 'Miles Davis', releaseTitle: 'Kind of Blue', requestKind: 'track', trackTitle: 'So What' } });
    assert.deepEqual(asked, [{ metadataReleaseId: 'edition-1', trackTitle: 'So What' }]);
    assert.equal(created[0].requestState, requestState);
    assert.equal(searches, inLibrary ? 0 : 1);
  }
});
test('album lookup failures reach the person with their own message', async () => {
  for (const [status, code] of [[503, 'media_request_metadata_unavailable'], [404, 'media_request_release_not_found']]) {
    const service = createLibraryMediaRequestService({
      mediaRequestStore: { createMediaRequest: async () => assert.fail('nothing may be saved') },
      releaseResolver: { resolveRelease: async () => { throw createApiError(status, code, 'plain message'); } },
    });
    await assert.rejects(service.createMediaRequest({ actorUserId: 'user-1', payload: { artistName: 'A', releaseTitle: 'B', requestKind: 'release' } }),
      { status, code, message: 'plain message' });
  }
});

test('createLibraryMediaRequestService classifies supported external URLs as fetchable requests', async (t) => {
  const createMediaRequest = t.mock.fn(async (payload) => ({
    id: 'request-2',
    requestKind: payload.requestKind,
    requestState: payload.requestState,
    requestedByUser: { id: payload.requestedByUserId, username: 'listener', role: 'requester' },
    requestedForUser: { id: payload.requestedForUserId, username: 'listener', role: 'requester' },
    sourceProvider: payload.sourceProvider,
    sourceUrl: payload.sourceUrl,
  }));
  const service = createLibraryMediaRequestService({
    mediaRequestStore: {
      createMediaRequest,
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 1, needsReview: 0, totalRequests: 1 }),
      listMediaRequests: async () => ({ mediaRequests: [] }),
    },
    metadataSearchService: {
      searchReleases: async () => ({ results: [] }),
    },
    releaseAvailabilityStore: {
      getReleaseAvailability: async () => null,
    },
    recordAuditEventFn: async () => {},
  });

  const mediaRequest = await service.createMediaRequest({
    actorUserId: 'user-2',
    payload: {
      requestKind: 'external_url',
      sourceUrl: 'https://open.spotify.com/playlist/12345',
    },
  });

  assert.equal(createMediaRequest.mock.calls[0].arguments[0].requestState, 'needs_fetch');
  assert.equal(createMediaRequest.mock.calls[0].arguments[0].sourceProvider, 'spotify');
  assert.equal(mediaRequest.requestState, 'needs_fetch');
});

test('createLibraryMediaRequestService rejects invalid request payloads before persistence', async () => {
  const service = createLibraryMediaRequestService({
    mediaRequestStore: {
      createMediaRequest: async () => {
        throw new Error('Should not be called');
      },
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 0, needsReview: 0, totalRequests: 0 }),
      listMediaRequests: async () => ({ mediaRequests: [] }),
    },
    metadataSearchService: {
      searchReleases: async () => ({ results: [] }),
    },
    releaseAvailabilityStore: {
      getReleaseAvailability: async () => null,
    },
    recordAuditEventFn: async () => {},
  });

  await assert.rejects(
    () => service.createMediaRequest({
      actorUserId: 'user-1',
      payload: { requestKind: 'release', artistName: 'Daft Punk' },
    }),
    (error) => error?.code === 'validation_error',
  );
});

test('createLibraryMediaRequestService creates fan-out child requests when requestedForUserIds has multiple targets', async (t) => {
  const createMediaRequest = t.mock.fn(async (payload) => ({
    id: `request-${createMediaRequest.mock.callCount() + 1}`,
    requestKind: payload.requestKind,
    requestState: payload.requestState,
    requestedByUser: { id: payload.requestedByUserId, username: 'admin', role: 'admin' },
    requestedForUser: { id: payload.requestedForUserId, username: `user-${payload.requestedForUserId}`, role: 'requester' },
    existingMatch: null,
    artistName: payload.artistName,
    releaseTitle: payload.releaseTitle,
    linkedRequestId: null,
    fanOutParentId: payload.fanOutParentId ?? null,
    fanOutChildCount: payload.fanOutChildCount ?? 0,
  }));

  const createFanOutChildRequests = t.mock.fn(async ({ parentRequest, targetUserIds }) => {
    return targetUserIds.map((targetUserId, idx) => ({
      id: `child-${idx + 1}`,
      requestKind: parentRequest.requestKind,
      requestState: parentRequest.requestState,
      requestedByUser: parentRequest.requestedByUser,
      requestedForUser: { id: targetUserId, username: `user-${targetUserId}`, role: 'requester' },
      existingMatch: null,
      fanOutParentId: parentRequest.id,
      fanOutChildCount: 0,
    }));
  });

  const updateFanOutChildCount = t.mock.fn(async () => {});
  const recordAuditEventFn = t.mock.fn(async () => {});
  const recordActivityEventFn = t.mock.fn(async () => {});

  const getAppUserById = t.mock.fn(async ({ userId }) => {
    const users = {
      'admin-1': { id: 'admin-1', username: 'admin', role: 'admin', isDisabled: false, plexProfile: null },
      'user-1': { id: 'user-1', username: 'listener1', role: 'requester', isDisabled: false, plexProfile: null },
      'user-2': { id: 'user-2', username: 'listener2', role: 'requester', isDisabled: false, plexProfile: null },
      'user-3': { id: 'user-3', username: 'listener3', role: 'requester', isDisabled: false, plexProfile: null },
    };
    return users[userId] ?? null;
  });

  const service = createLibraryMediaRequestService({
    getAppUserById,
    mediaRequestStore: {
      createMediaRequest,
      createFanOutChildRequests,
      updateFanOutChildCount,
      findActiveDuplicateRequest: async () => null,
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 1, needsReview: 0, totalRequests: 1 }),
      listMediaRequests: async () => ({ mediaRequests: [] }),
    },
    metadataSearchService: {
      searchReleases: t.mock.fn(async () => ({ results: [] })),
    },
    releaseAvailabilityStore: {
      getReleaseAvailability: async () => null,
    },
    recordActivityEventFn,
    recordAuditEventFn,
  });

  const result = await service.createMediaRequest({
    actorUserId: 'admin-1',
    actorUserRole: 'admin',
    payload: {
      artistName: 'Daft Punk',
      releaseTitle: 'Discovery',
      requestKind: 'release',
      requestedForUserIds: ['user-1', 'user-2', 'user-3'],
    },
    requestMetadata: { ipAddress: '127.0.0.1', userAgent: 'Test/1.0' },
  });

  assert.equal(createMediaRequest.mock.callCount(), 1);
  assert.equal(createMediaRequest.mock.calls[0].arguments[0].requestedForUserId, 'user-1');
  assert.equal(createFanOutChildRequests.mock.callCount(), 1);
  assert.deepEqual(
    createFanOutChildRequests.mock.calls[0].arguments[0].targetUserIds,
    ['user-2', 'user-3'],
  );
  assert.equal(updateFanOutChildCount.mock.callCount(), 1);
  assert.equal(result.fanOut.childCount, 2);
  assert.equal(result.fanOut.totalTargets, 3);
  assert.equal(result.fanOut.ineligible.length, 0);
  assert.ok(recordAuditEventFn.mock.callCount() >= 2);
});

test('createLibraryMediaRequestService fan-out skips ineligible targets', async (t) => {
  const createMediaRequest = t.mock.fn(async (payload) => ({
    id: 'parent-1',
    requestKind: payload.requestKind,
    requestState: payload.requestState,
    requestedByUser: { id: payload.requestedByUserId, username: 'admin', role: 'admin' },
    requestedForUser: { id: payload.requestedForUserId, username: 'eligible', role: 'requester' },
    existingMatch: null,
    artistName: payload.artistName,
    releaseTitle: payload.releaseTitle,
    linkedRequestId: null,
    fanOutParentId: null,
    fanOutChildCount: 0,
  }));

  const createFanOutChildRequests = t.mock.fn(async () => [
    { id: 'child-1', fanOutParentId: 'parent-1', fanOutChildCount: 0 },
  ]);
  const updateFanOutChildCount = t.mock.fn(async () => {});
  const recordAuditEventFn = t.mock.fn(async () => {});

  const getAppUserById = t.mock.fn(async ({ userId }) => {
    if (userId === 'admin-1') return { id: 'admin-1', username: 'admin', role: 'admin', isDisabled: false, plexProfile: null };
    if (userId === 'eligible-1') return { id: 'eligible-1', username: 'eligible', role: 'requester', isDisabled: false, plexProfile: null };
    if (userId === 'disabled-1') return { id: 'disabled-1', username: 'disabled', role: 'requester', isDisabled: true, plexProfile: null };
    return null;
  });

  const service = createLibraryMediaRequestService({
    getAppUserById,
    mediaRequestStore: {
      createMediaRequest,
      createFanOutChildRequests,
      updateFanOutChildCount,
      findActiveDuplicateRequest: async () => null,
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 1, needsReview: 0, totalRequests: 1 }),
      listMediaRequests: async () => ({ mediaRequests: [] }),
    },
    metadataSearchService: {
      searchReleases: t.mock.fn(async () => ({ results: [] })),
    },
    releaseAvailabilityStore: {
      getReleaseAvailability: async () => null,
    },
    recordAuditEventFn,
  });

  const result = await service.createMediaRequest({
    actorUserId: 'admin-1',
    actorUserRole: 'admin',
    payload: {
      artistName: 'Daft Punk',
      releaseTitle: 'Discovery',
      requestKind: 'release',
      requestedForUserIds: ['eligible-1', 'disabled-1'],
    },
    requestMetadata: { ipAddress: '127.0.0.1', userAgent: 'Test/1.0' },
  });

  assert.equal(result.fanOut.ineligible.length, 1);
  assert.equal(result.fanOut.ineligible[0].reasonCode, 'media_request_target_disabled');
  assert.equal(result.fanOut.totalTargets, 1);
});

test('createLibraryMediaRequestService fan-out with single target falls through to single-request path', async (t) => {
  const createMediaRequest = t.mock.fn(async (payload) => ({
    id: 'request-1',
    requestKind: payload.requestKind,
    requestState: payload.requestState,
    requestedByUser: { id: payload.requestedByUserId, username: 'admin', role: 'admin' },
    requestedForUser: { id: payload.requestedForUserId, username: 'target', role: 'requester' },
    existingMatch: null,
    artistName: payload.artistName,
    releaseTitle: payload.releaseTitle,
    linkedRequestId: null,
  }));

  const createFanOutChildRequests = t.mock.fn(async () => []);
  const recordAuditEventFn = t.mock.fn(async () => {});

  const getAppUserById = t.mock.fn(async ({ userId }) => {
    if (userId === 'admin-1') return { id: 'admin-1', username: 'admin', role: 'admin', isDisabled: false, plexProfile: null };
    if (userId === 'user-1') return { id: 'user-1', username: 'target', role: 'requester', isDisabled: false, plexProfile: null };
    return null;
  });

  const service = createLibraryMediaRequestService({
    getAppUserById,
    mediaRequestStore: {
      createMediaRequest,
      createFanOutChildRequests,
      findActiveDuplicateRequest: async () => null,
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 1, needsReview: 0, totalRequests: 1 }),
      listMediaRequests: async () => ({ mediaRequests: [] }),
    },
    metadataSearchService: {
      searchReleases: t.mock.fn(async () => ({ results: [] })),
    },
    releaseAvailabilityStore: {
      getReleaseAvailability: async () => null,
    },
    recordAuditEventFn,
  });

  const result = await service.createMediaRequest({
    actorUserId: 'admin-1',
    actorUserRole: 'admin',
    payload: {
      artistName: 'Daft Punk',
      releaseTitle: 'Discovery',
      requestKind: 'release',
      requestedForUserIds: ['user-1'],
    },
    requestMetadata: { ipAddress: '127.0.0.1', userAgent: 'Test/1.0' },
  });

  assert.equal(createMediaRequest.mock.callCount(), 1);
  assert.equal(createFanOutChildRequests.mock.callCount(), 0);
  assert.equal(result.linked, false);
});

test('createLibraryMediaRequestService fan-out rejects non-admin multi-target requests', async () => {
  const service = createLibraryMediaRequestService({
    mediaRequestStore: {
      createMediaRequest: async () => { throw new Error('should not be called'); },
      findActiveDuplicateRequest: async () => null,
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 0, needsReview: 0, totalRequests: 0 }),
      listMediaRequests: async () => ({ mediaRequests: [] }),
    },
    metadataSearchService: {
      searchReleases: async () => ({ results: [] }),
    },
    releaseAvailabilityStore: {
      getReleaseAvailability: async () => null,
    },
    recordAuditEventFn: async () => {},
  });

  await assert.rejects(
    service.createMediaRequest({
      actorUserId: 'user-1',
      actorUserRole: 'requester',
      payload: {
        artistName: 'Daft Punk',
        releaseTitle: 'Discovery',
        requestKind: 'release',
        requestedForUserIds: ['user-1', 'user-2'],
      },
      requestMetadata: {},
    }),
    (error) => error?.status === 403 && error?.code === 'forbidden',
  );
});

test('createLibraryMediaRequestService fan-out rejects when all targets are ineligible', async (t) => {
  const createMediaRequest = t.mock.fn(async () => { throw new Error('should not be called'); });
  const getAppUserById = t.mock.fn(async ({ userId }) => ({
    id: userId,
    username: `disabled-${userId}`,
    role: 'requester',
    isDisabled: true,
    plexProfile: null,
  }));

  const service = createLibraryMediaRequestService({
    getAppUserById,
    mediaRequestStore: {
      createMediaRequest,
      findActiveDuplicateRequest: async () => null,
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 0, needsReview: 0, totalRequests: 0 }),
      listMediaRequests: async () => ({ mediaRequests: [] }),
    },
    metadataSearchService: {
      searchReleases: t.mock.fn(async () => ({ results: [] })),
    },
    releaseAvailabilityStore: {
      getReleaseAvailability: async () => null,
    },
    recordAuditEventFn: async () => {},
  });

  await assert.rejects(
    service.createMediaRequest({
      actorUserId: 'admin-1',
      actorUserRole: 'admin',
      payload: {
        artistName: 'Daft Punk',
        releaseTitle: 'Discovery',
        requestKind: 'release',
        requestedForUserIds: ['disabled-1', 'disabled-2'],
      },
      requestMetadata: {},
    }),
    (error) => error?.status === 409 && error?.code === 'media_request_no_eligible_targets',
  );
});

test('createLibraryMediaRequestService fan-out validates requestedForUserIds array length', async () => {
  const service = createLibraryMediaRequestService({
    mediaRequestStore: {
      createMediaRequest: async () => { throw new Error('should not be called'); },
      findActiveDuplicateRequest: async () => null,
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 0, needsReview: 0, totalRequests: 0 }),
      listMediaRequests: async () => ({ mediaRequests: [] }),
    },
    metadataSearchService: {
      searchReleases: async () => ({ results: [] }),
    },
    releaseAvailabilityStore: {
      getReleaseAvailability: async () => null,
    },
    recordAuditEventFn: async () => {},
  });

  const ids = Array.from({ length: 51 }, (_, i) => `user-${i + 1}`);
  await assert.rejects(
    service.createMediaRequest({
      actorUserId: 'admin-1',
      actorUserRole: 'admin',
      payload: {
        artistName: 'Daft Punk',
        releaseTitle: 'Discovery',
        requestKind: 'release',
        requestedForUserIds: ids,
      },
      requestMetadata: {},
    }),
    (error) => error?.status === 400 && error?.code === 'validation_error',
  );
});

test('createLibraryMediaRequestService preserves lock conflicts from external intake planning', async () => {
  const service = createLibraryMediaRequestService({
    externalIntakeService: {
      queueExternalMediaRequestPlanning: async () => {
        throw createApiError(409, 'recovery_lock_conflict', 'A conflicting maintenance lock prevents library external intake planning');
      },
    },
    mediaRequestStore: {
      createMediaRequest: async () => ({
        id: 'request-9',
        requestKind: 'external_url',
        requestState: 'needs_fetch',
        sourceUrl: 'https://open.spotify.com/playlist/12345',
      }),
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 1, needsReview: 0, totalRequests: 1 }),
      listMediaRequests: async () => ({ mediaRequests: [] }),
    },
    metadataSearchService: {
      searchReleases: async () => ({ results: [] }),
    },
    releaseAvailabilityStore: {
      getReleaseAvailability: async () => null,
    },
    recordAuditEventFn: async () => {},
  });

  await assert.rejects(
    () => service.createMediaRequest({
      actorUserId: 'user-9',
      payload: {
        requestKind: 'external_url',
        sourceUrl: 'https://open.spotify.com/playlist/12345',
      },
    }),
    (error) => error.code === 'recovery_lock_conflict',
  );
});

test('buildMediaRequestSummary exposes fulfillment counts and recent request statuses', async () => {
  const service = createLibraryMediaRequestService({
    mediaRequestFulfillmentService: createLibraryMediaRequestFulfillmentService({
      listImportCandidatesBySourceMediaRequestIds: async () => ([
        {
          id: 'candidate-1',
          normalizedPayload: {
            requestOwnership: {
              sourceMediaRequestId: 'request-2',
            },
          },
          status: 'downloading',
          updatedAt: '2026-05-04T11:00:00.000Z',
        },
      ]),
    }),
    mediaRequestStore: {
      createMediaRequest: async () => {
        throw new Error('Should not be called');
      },
      getMediaRequestCounts: async () => ({ alreadyExists: 1, needsFetch: 1, needsReview: 1, totalRequests: 3 }),
      countMediaRequests: async () => 3,
      listMediaRequests: async () => ({
        mediaRequests: [
          {
            id: 'request-1',
            requestedByUser: {
              id: 'admin-1',
              username: 'owner',
            },
            requestedForUser: {
              id: 'user-7',
              username: 'listener',
            },
            requestState: 'already_exists',
            updatedAt: '2026-05-04T10:00:00.000Z',
          },
          {
            id: 'request-2',
            requestedByUser: {
              id: 'admin-1',
              username: 'owner',
            },
            requestedForUser: {
              id: 'user-7',
              username: 'listener',
            },
            requestState: 'needs_fetch',
            updatedAt: '2026-05-04T11:00:00.000Z',
          },
          {
            id: 'request-3',
            requestedByUser: {
              id: 'user-7',
              username: 'listener',
            },
            requestedForUser: {
              id: 'user-7',
              username: 'listener',
            },
            requestState: 'needs_review',
            updatedAt: '2026-05-04T12:00:00.000Z',
          },
        ],
      }),
    },
    mediaRequestNotificationService: createLibraryMediaRequestNotificationService({
      nowFn: () => new Date('2026-05-04T12:30:00.000Z'),
    }),
    metadataSearchService: {
      searchReleases: async () => ({ results: [] }),
    },
    releaseAvailabilityStore: {
      getReleaseAvailability: async () => null,
    },
    recordAuditEventFn: async () => {},
  });

  const summary = await service.buildMediaRequestSummary({ requestedForUserId: 'user-7' });

  assert.deepEqual(summary.fulfillmentCounts, {
    active: 1,
    alreadyAvailable: 1,
    downloading: 1,
    failed: 0,
    fulfilled: 0,
    importPending: 0,
    queued: 0,
    satisfied: 1,
    totalRequests: 3,
    underReview: 1,
  });
  assert.equal(summary.summary.status, 'active');
  assert.equal(summary.notificationFeed.checkedAt, '2026-05-04T12:30:00.000Z');
  assert.equal(summary.notificationFeed.counts.total, 5);
  assert.equal(summary.notificationFeed.counts.byCategory.delegated_request, 2);
  assert.equal(summary.notificationFeed.notifications[0].title, 'Request under review');
  assert.equal(summary.recentRequests[0].fulfillmentStatus.code, 'already_available');
  assert.equal(summary.recentRequests[1].fulfillmentStatus.code, 'downloading');
  assert.equal(summary.recentRequests[2].fulfillmentStatus.code, 'under_review');
});

test('createLibraryMediaRequestService allows admins to create delegated requests for eligible users', async (t) => {
  const createMediaRequest = t.mock.fn(async (payload) => ({
    id: 'request-10',
    requestKind: payload.requestKind,
    requestState: payload.requestState,
    requestedByUser: { id: payload.requestedByUserId, username: 'admin', role: 'admin' },
    requestedForUser: { id: payload.requestedForUserId, username: 'plex-user', role: 'requester' },
  }));
  const recordAuditEventFn = t.mock.fn(async () => {});
  const service = createLibraryMediaRequestService({
    getAppUserById: t.mock.fn(async () => ({
      id: 'user-plex-4',
      isDisabled: false,
      plexProfile: {
        accessPolicy: {
          needsOperatorReview: false,
          reasonCode: 'plex_shared_library_access',
          requestTargetingEligible: true,
        },
      },
    })),
    mediaRequestStore: {
      createMediaRequest,
      findActiveDuplicateRequest: async () => null,
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 1, needsReview: 0, totalRequests: 1 }),
      listMediaRequests: async () => ({ mediaRequests: [] }),
    },
    metadataSearchService: {
      searchReleases: async () => ({ results: [] }),
    },
    releaseAvailabilityStore: {
      getReleaseAvailability: async () => null,
    },
    recordAuditEventFn,
  });

  await service.createMediaRequest({
    actorUserId: 'admin-1',
    actorUserRole: 'admin',
    payload: {
      artistName: 'Burial',
      releaseTitle: 'Untrue',
      requestKind: 'release',
      requestedForUserId: 'user-plex-4',
    },
  });

  assert.equal(createMediaRequest.mock.calls[0].arguments[0].requestedByUserId, 'admin-1');
  assert.equal(createMediaRequest.mock.calls[0].arguments[0].requestedForUserId, 'user-plex-4');
  assert.equal(recordAuditEventFn.mock.calls[0].arguments[0].details.delegated, true);
});

test('createLibraryMediaRequestService rejects delegated targets for non-admin users', async () => {
  const service = createLibraryMediaRequestService({
    mediaRequestStore: {
      createMediaRequest: async () => {
        throw new Error('Should not be called');
      },
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 0, needsReview: 0, totalRequests: 0 }),
      listMediaRequests: async () => ({ mediaRequests: [] }),
    },
    metadataSearchService: {
      searchReleases: async () => ({ results: [] }),
    },
    releaseAvailabilityStore: {
      getReleaseAvailability: async () => null,
    },
    recordAuditEventFn: async () => {},
  });

  await assert.rejects(
    () => service.createMediaRequest({
      actorUserId: 'user-2',
      actorUserRole: 'requester',
      payload: {
        artistName: 'Massive Attack',
        releaseTitle: 'Mezzanine',
        requestKind: 'release',
        requestedForUserId: 'user-3',
      },
    }),
    (error) => error?.code === 'forbidden',
  );
});

test('createLibraryMediaRequestService rejects delegated targets that still require Plex access review', async () => {
  const service = createLibraryMediaRequestService({
    getAppUserById: async () => ({
      id: 'user-plex-9',
      isDisabled: false,
      plexProfile: {
        accessPolicy: {
          needsOperatorReview: true,
          reasonCode: 'plex_member_access_unconfirmed',
          requestTargetingEligible: false,
        },
      },
    }),
    mediaRequestStore: {
      createMediaRequest: async () => {
        throw new Error('Should not be called');
      },
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 0, needsReview: 0, totalRequests: 0 }),
      listMediaRequests: async () => ({ mediaRequests: [] }),
    },
    metadataSearchService: {
      searchReleases: async () => ({ results: [] }),
    },
    releaseAvailabilityStore: {
      getReleaseAvailability: async () => null,
    },
    recordAuditEventFn: async () => {},
  });

  await assert.rejects(
    () => service.createMediaRequest({
      actorUserId: 'admin-3',
      actorUserRole: 'admin',
      payload: {
        artistName: 'Aphex Twin',
        releaseTitle: 'Selected Ambient Works 85-92',
        requestKind: 'release',
        requestedForUserId: 'user-plex-9',
      },
    }),
    (error) => error?.code === 'media_request_target_ineligible',
  );
});

test('createLibraryMediaRequestService links duplicate requests by text match when no MBID', async (t) => {
  const createMediaRequest = t.mock.fn(async (payload) => ({
    id: 'request-linked-text',
    linkedRequestId: payload.linkedRequestId,
    requestKind: payload.requestKind,
    requestState: payload.requestState,
    requestedByUser: { id: payload.requestedByUserId, username: 'listener-3', role: 'requester' },
    requestedForUser: { id: payload.requestedForUserId, username: 'listener-3', role: 'requester' },
  }));
  const service = createLibraryMediaRequestService({
    mediaRequestStore: {
      createMediaRequest,
      findActiveDuplicateRequest: t.mock.fn(async ({ musicbrainzReleaseId, artistName, releaseTitle }) => {
        if (!musicbrainzReleaseId && artistName && releaseTitle) {
          return {
            id: 'request-primary-text',
            requestedForUser: { id: 'user-A' },
            requestState: 'needs_fetch',
          };
        }
        return null;
      }),
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 1, needsReview: 0, totalRequests: 1 }),
      listMediaRequests: async () => ({ mediaRequests: [] }),
    },
    metadataSearchService: {
      searchReleases: async () => ({ results: [] }),
    },
    releaseAvailabilityStore: {
      getReleaseAvailability: async () => null,
    },
    recordAuditEventFn: async () => {},
  });

  const mediaRequest = await service.createMediaRequest({
    actorUserId: 'user-C',
    payload: {
      artistName: 'Burial',
      releaseTitle: 'Untrue',
      requestKind: 'release',
    },
  });

  assert.equal(mediaRequest.linked, true);
  assert.equal(createMediaRequest.mock.calls[0].arguments[0].linkedRequestId, 'request-primary-text');
});

test('createLibraryMediaRequestService creates unlinked request when no duplicate exists', async (t) => {
  const createMediaRequest = t.mock.fn(async (payload) => ({
    id: 'request-solo',
    linkedRequestId: payload.linkedRequestId,
    requestKind: payload.requestKind,
    requestState: payload.requestState,
    requestedByUser: { id: payload.requestedByUserId, username: 'listener', role: 'requester' },
    requestedForUser: { id: payload.requestedForUserId, username: 'listener', role: 'requester' },
  }));
  const service = createLibraryMediaRequestService({
    mediaRequestStore: {
      createMediaRequest,
      findActiveDuplicateRequest: t.mock.fn(async () => null),
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 1, needsReview: 0, totalRequests: 1 }),
      listMediaRequests: async () => ({ mediaRequests: [] }),
    },
    metadataSearchService: {
      searchReleases: async () => ({ results: [] }),
    },
    releaseAvailabilityStore: {
      getReleaseAvailability: async () => null,
    },
    recordAuditEventFn: async () => {},
  });

  const mediaRequest = await service.createMediaRequest({
    actorUserId: 'user-1',
    payload: {
      artistName: 'Boards of Canada',
      releaseTitle: 'Music Has the Right to Children',
      requestKind: 'release',
    },
  });

  assert.equal(mediaRequest.linked, false);
  assert.equal(createMediaRequest.mock.calls[0].arguments[0].linkedRequestId, null);
});

test('createLibraryMediaRequestService stores expectedReleaseDate for pre-requests', async (t) => {
  const createMediaRequest = t.mock.fn(async (payload) => ({
    id: 'request-prerequest',
    expectedReleaseDate: payload.expectedReleaseDate,
    requestKind: payload.requestKind,
    requestState: payload.requestState,
    requestedByUser: { id: payload.requestedByUserId, username: 'listener', role: 'requester' },
    requestedForUser: { id: payload.requestedForUserId, username: 'listener', role: 'requester' },
  }));
  const service = createLibraryMediaRequestService({
    mediaRequestStore: {
      createMediaRequest,
      findActiveDuplicateRequest: t.mock.fn(async () => null),
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 1, needsReview: 0, totalRequests: 1 }),
      listMediaRequests: async () => ({ mediaRequests: [] }),
    },
    metadataSearchService: {
      searchReleases: async () => ({ results: [] }),
    },
    releaseAvailabilityStore: {
      getReleaseAvailability: async () => null,
    },
    recordAuditEventFn: async () => {},
  });

  await service.createMediaRequest({
    actorUserId: 'user-1',
    payload: {
      artistName: 'Radiohead',
      expectedReleaseDate: '2099-12-01',
      releaseTitle: 'Future Album',
      requestKind: 'release',
    },
  });

  assert.equal(createMediaRequest.mock.calls[0].arguments[0].expectedReleaseDate, '2099-12-01');
});

test('createLibraryMediaRequestService normalizes partial expectedReleaseDate values', async (t) => {
  const createMediaRequest = t.mock.fn(async (payload) => ({
    id: 'request-prerequest',
    expectedReleaseDate: payload.expectedReleaseDate,
    requestKind: payload.requestKind,
    requestState: payload.requestState,
    requestedByUser: { id: payload.requestedByUserId, username: 'listener', role: 'requester' },
    requestedForUser: { id: payload.requestedForUserId, username: 'listener', role: 'requester' },
  }));
  const service = createLibraryMediaRequestService({
    mediaRequestStore: {
      createMediaRequest,
      findActiveDuplicateRequest: t.mock.fn(async () => null),
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 1, needsReview: 0, totalRequests: 1 }),
      listMediaRequests: async () => ({ mediaRequests: [] }),
    },
    metadataSearchService: {
      searchReleases: async () => ({ results: [] }),
    },
    releaseAvailabilityStore: {
      getReleaseAvailability: async () => null,
    },
    recordAuditEventFn: async () => {},
  });

  await service.createMediaRequest({
    actorUserId: 'user-1',
    payload: {
      artistName: 'Radiohead',
      expectedReleaseDate: '2000',
      releaseTitle: 'Kid A',
      requestKind: 'release',
    },
  });

  assert.equal(createMediaRequest.mock.calls[0].arguments[0].expectedReleaseDate, '2000-01-01');
});

test('createLibraryMediaRequestService passes null expectedReleaseDate when not provided', async (t) => {
  const createMediaRequest = t.mock.fn(async (payload) => ({
    id: 'request-no-date',
    expectedReleaseDate: payload.expectedReleaseDate,
    requestKind: payload.requestKind,
    requestState: payload.requestState,
    requestedByUser: { id: payload.requestedByUserId, username: 'listener', role: 'requester' },
    requestedForUser: { id: payload.requestedForUserId, username: 'listener', role: 'requester' },
  }));
  const service = createLibraryMediaRequestService({
    mediaRequestStore: {
      createMediaRequest,
      findActiveDuplicateRequest: t.mock.fn(async () => null),
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 1, needsReview: 0, totalRequests: 1 }),
      listMediaRequests: async () => ({ mediaRequests: [] }),
    },
    metadataSearchService: {
      searchReleases: async () => ({ results: [] }),
    },
    releaseAvailabilityStore: {
      getReleaseAvailability: async () => null,
    },
    recordAuditEventFn: async () => {},
  });

  await service.createMediaRequest({
    actorUserId: 'user-1',
    payload: {
      artistName: 'Portishead',
      releaseTitle: 'Third',
      requestKind: 'release',
    },
  });

  assert.equal(createMediaRequest.mock.calls[0].arguments[0].expectedReleaseDate, null);
});

test('createLibraryMediaRequestService rejects malformed expectedReleaseDate', async () => {
  const service = createLibraryMediaRequestService({
    mediaRequestStore: {
      createMediaRequest: async () => {
        throw new Error('Should not be called');
      },
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 0, needsReview: 0, totalRequests: 0 }),
      listMediaRequests: async () => ({ mediaRequests: [] }),
    },
    metadataSearchService: {
      searchReleases: async () => ({ results: [] }),
    },
    releaseAvailabilityStore: {
      getReleaseAvailability: async () => null,
    },
    recordAuditEventFn: async () => {},
  });

  await assert.rejects(
    () => service.createMediaRequest({
      actorUserId: 'user-1',
      payload: {
        artistName: 'Boards of Canada',
        expectedReleaseDate: 'not-a-date',
        releaseTitle: 'Geogaddi',
        requestKind: 'release',
      },
    }),
    (error) => error?.code === 'validation_error',
  );
});

test('reassignMediaRequest rejects non-admin callers', async () => {
  const service = createLibraryMediaRequestService({
    mediaRequestStore: {
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 0, needsReview: 0, totalRequests: 0 }),
      listMediaRequests: async () => ({ mediaRequests: [] }),
    },
    recordAuditEventFn: async () => {},
  });

  await assert.rejects(
    () => service.reassignMediaRequest({
      actorUserId: 'user-1',
      actorUserRole: 'requester',
      mediaRequestId: 'request-1',
      newRequestedForUserId: 'user-2',
    }),
    (error) => error?.status === 403 && error?.code === 'forbidden',
  );
});

test('reassignMediaRequest rejects unknown media request ids', async (t) => {
  const service = createLibraryMediaRequestService({
    mediaRequestStore: {
      getMediaRequestById: t.mock.fn(async () => null),
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 0, needsReview: 0, totalRequests: 0 }),
      listMediaRequests: async () => ({ mediaRequests: [] }),
    },
    recordAuditEventFn: async () => {},
  });

  await assert.rejects(
    () => service.reassignMediaRequest({
      actorUserId: 'admin-1',
      actorUserRole: 'admin',
      mediaRequestId: 'nonexistent-request',
      newRequestedForUserId: 'user-2',
    }),
    (error) => error?.status === 404 && error?.code === 'media_request_not_found',
  );
});

test('reassignMediaRequest rejects reassignment to the same user', async (t) => {
  const service = createLibraryMediaRequestService({
    mediaRequestStore: {
      getMediaRequestById: t.mock.fn(async () => ({
        id: 'request-1',
        requestedForUser: { id: 'user-2', role: 'requester', username: 'same-user' },
      })),
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 0, needsReview: 0, totalRequests: 0 }),
      listMediaRequests: async () => ({ mediaRequests: [] }),
    },
    recordAuditEventFn: async () => {},
  });

  await assert.rejects(
    () => service.reassignMediaRequest({
      actorUserId: 'admin-1',
      actorUserRole: 'admin',
      mediaRequestId: 'request-1',
      newRequestedForUserId: 'user-2',
    }),
    (error) => error?.status === 409 && error?.code === 'reassignment_noop',
  );
});

test('reassignMediaRequest rejects ineligible target users', async (t) => {
  const service = createLibraryMediaRequestService({
    getAppUserById: t.mock.fn(async () => ({
      id: 'user-ineligible',
      isDisabled: true,
      role: 'requester',
      username: 'disabled-user',
    })),
    mediaRequestStore: {
      getMediaRequestById: t.mock.fn(async () => ({
        id: 'request-1',
        requestedForUser: { id: 'user-old', role: 'requester', username: 'old-user' },
      })),
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 0, needsReview: 0, totalRequests: 0 }),
      listMediaRequests: async () => ({ mediaRequests: [] }),
    },
    recordAuditEventFn: async () => {},
  });

  await assert.rejects(
    () => service.reassignMediaRequest({
      actorUserId: 'admin-1',
      actorUserRole: 'admin',
      mediaRequestId: 'request-1',
      newRequestedForUserId: 'user-ineligible',
    }),
    (error) => error?.status === 409 && error?.code === 'media_request_target_ineligible',
  );
});

test('reassignMediaRequest updates ownership and records both domain event and audit event', async (t) => {
  const updateRequestedForUserId = t.mock.fn(async () => true);
  const insertMediaRequestEvent = t.mock.fn(async () => {});
  const recordAuditEventFn = t.mock.fn(async () => {});
  const recordActivityEventFn = t.mock.fn(async () => {});
  const insertActivityEvent = t.mock.fn(async () => {});

  const service = createLibraryMediaRequestService({
    activityEventStore: { insertActivityEvent },
    getAppUserById: t.mock.fn(async () => ({
      id: 'user-new',
      username: 'new-target',
      disabled: false,
      role: 'requester',
    })),
    mediaRequestStore: {
      getMediaRequestById: t.mock.fn(async () => ({
        artistName: 'Aphex Twin',
        id: 'request-1',
        releaseTitle: 'Selected Ambient Works 85-92',
        requestKind: 'release',
        requestedForUser: { id: 'user-old', role: 'requester', username: 'old-target' },
        requestState: 'needs_fetch',
      })),
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 0, needsReview: 0, totalRequests: 0 }),
      insertMediaRequestEvent,
      listMediaRequests: async () => ({ mediaRequests: [] }),
      updateRequestedForUserId,
    },
    recordActivityEventFn,
    recordAuditEventFn,
  });

  const _result = await service.reassignMediaRequest({
    actorUserId: 'admin-1',
    actorUserRole: 'admin',
    mediaRequestId: 'request-1',
    newRequestedForUserId: 'user-new',
    reason: 'User account transfer',
    requestMetadata: { ipAddress: '10.0.0.1', userAgent: 'TestAgent/1.0' },
  });

  assert.equal(updateRequestedForUserId.mock.callCount(), 1);
  assert.deepEqual(updateRequestedForUserId.mock.calls[0].arguments[0], {
    mediaRequestId: 'request-1',
    newRequestedForUserId: 'user-new',
    queryable: requestTransactionClient,
  });

  assert.equal(insertMediaRequestEvent.mock.callCount(), 1);
  const eventArgs = insertMediaRequestEvent.mock.calls[0].arguments[0];
  assert.equal(eventArgs.mediaRequestId, 'request-1');
  assert.equal(eventArgs.eventType, 'reassigned');
  assert.equal(eventArgs.previousRequestedForUserId, 'user-old');
  assert.equal(eventArgs.newRequestedForUserId, 'user-new');
  assert.equal(eventArgs.reason, 'User account transfer');
  assert.equal(eventArgs.actorUserId, 'admin-1');

  assert.equal(recordAuditEventFn.mock.callCount(), 1);
  const auditArgs = recordAuditEventFn.mock.calls[0].arguments[0];
  assert.equal(auditArgs.eventType, 'media_request_reassigned');
  assert.equal(auditArgs.entityId, 'request-1');
  assert.equal(auditArgs.ipAddress, '10.0.0.1');

  assert.equal(recordActivityEventFn.mock.callCount(), 0);
  assert.equal(insertActivityEvent.mock.callCount(), 1);
  assert.equal(insertActivityEvent.mock.calls[0].arguments[0].eventType, 'request_reassigned');
});

test('reassignMediaRequest works without a reason', async (t) => {
  const updateRequestedForUserId = t.mock.fn(async () => true);
  const insertMediaRequestEvent = t.mock.fn(async () => {});

  const service = createLibraryMediaRequestService({
    getAppUserById: t.mock.fn(async () => ({
      id: 'user-new',
      username: 'new-target',
      disabled: false,
      role: 'requester',
    })),
    mediaRequestStore: {
      getMediaRequestById: t.mock.fn(async () => ({
        artistName: 'Massive Attack',
        id: 'request-2',
        releaseTitle: 'Mezzanine',
        requestKind: 'release',
        requestedForUser: { id: 'user-old', role: 'requester', username: 'old-target' },
        requestState: 'needs_fetch',
      })),
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 0, needsReview: 0, totalRequests: 0 }),
      insertMediaRequestEvent,
      listMediaRequests: async () => ({ mediaRequests: [] }),
      updateRequestedForUserId,
    },
    recordAuditEventFn: async () => {},
  });

  await service.reassignMediaRequest({
    actorUserId: 'admin-1',
    actorUserRole: 'admin',
    mediaRequestId: 'request-2',
    newRequestedForUserId: 'user-new',
  });

  assert.equal(insertMediaRequestEvent.mock.callCount(), 1);
  assert.equal(insertMediaRequestEvent.mock.calls[0].arguments[0].reason, null);
});

test('reassignMediaRequest rejects missing newRequestedForUserId', async () => {
  const service = createLibraryMediaRequestService({
    mediaRequestStore: {
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 0, needsReview: 0, totalRequests: 0 }),
      listMediaRequests: async () => ({ mediaRequests: [] }),
    },
    recordAuditEventFn: async () => {},
  });

  await assert.rejects(
    () => service.reassignMediaRequest({
      actorUserId: 'admin-1',
      actorUserRole: 'admin',
      mediaRequestId: 'request-1',
      newRequestedForUserId: '',
    }),
    (error) => error?.code === 'validation_error',
  );
});

test('cancelMediaRequest cascades cancellation to fan-out children', async (t) => {
  const getMediaRequestById = t.mock.fn(async () => ({
    artistName: 'Boards of Canada',
    fanOutChildCount: 2,
    id: 'parent-1',
    releaseTitle: 'Music Has the Right to Children',
    requestKind: 'release',
    requestState: 'needs_fetch',
    requestedByUser: { id: 'admin-1', username: 'owner' },
    requestedForUser: { id: 'user-1', username: 'listener' },
  }));

  const updateRequestState = t.mock.fn(async () => true);
  const insertMediaRequestEvent = t.mock.fn(async () => {});
  const lockFanOutChildren = t.mock.fn(async () => [
    { id: 'child-1', requestState: 'needs_fetch' }, { id: 'child-2', requestState: 'needs_review' },
  ]);
  const recordAuditEventFn = t.mock.fn(async () => {});
  const recordActivityEventFn = t.mock.fn(async () => {});

  const service = createLibraryMediaRequestService({
    mediaRequestStore: {
      lockFanOutChildren,
      getMediaRequestById,
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 0, needsReview: 0, totalRequests: 0 }),
      insertMediaRequestEvent,
      listMediaRequests: async () => ({ mediaRequests: [] }),
      updateRequestState,
    },
    recordActivityEventFn,
    recordAuditEventFn,
  });

  const result = await service.cancelMediaRequest({
    actorUserId: 'admin-1',
    actorUserRole: 'admin',
    mediaRequestId: 'parent-1',
    reason: 'Duplicate',
  });

  assert.equal(result.cancelledChildCount, 2);
  assert.equal(lockFanOutChildren.mock.callCount(), 1);
  assert.equal(lockFanOutChildren.mock.calls[0].arguments[0].parentMediaRequestId, 'parent-1');

  assert.equal(insertMediaRequestEvent.mock.callCount(), 3);
  assert.equal(insertMediaRequestEvent.mock.calls[0].arguments[0].mediaRequestId, 'child-1');
  assert.equal(insertMediaRequestEvent.mock.calls[0].arguments[0].eventType, 'cancelled');
  assert.equal(insertMediaRequestEvent.mock.calls[1].arguments[0].mediaRequestId, 'child-2');
  assert.equal(insertMediaRequestEvent.mock.calls[2].arguments[0].mediaRequestId, 'parent-1');

  const auditCalls = recordAuditEventFn.mock.calls.map((c) => c.arguments[0].eventType);
  assert.ok(auditCalls.includes('media_request_cancelled'));
  assert.ok(auditCalls.includes('media_request_fan_out_cancelled'));
});

test('cancelMediaRequest skips cascade when request has no fan-out children', async (t) => {
  const getMediaRequestById = t.mock.fn(async () => ({
    artistName: 'Aphex Twin',
    fanOutChildCount: 0,
    id: 'request-1',
    releaseTitle: 'Selected Ambient Works 85-92',
    requestKind: 'release',
    requestState: 'needs_fetch',
    requestedByUser: { id: 'user-1', username: 'listener' },
    requestedForUser: { id: 'user-1', username: 'listener' },
  }));

  const updateRequestState = t.mock.fn(async () => true);
  const insertMediaRequestEvent = t.mock.fn(async () => {});
  const cancelFanOutChildren = t.mock.fn(async () => []);
  const recordAuditEventFn = t.mock.fn(async () => {});
  const recordActivityEventFn = t.mock.fn(async () => {});

  const service = createLibraryMediaRequestService({
    mediaRequestStore: {
      cancelFanOutChildren,
      getMediaRequestById,
      getMediaRequestCounts: async () => ({ alreadyExists: 0, needsFetch: 0, needsReview: 0, totalRequests: 0 }),
      insertMediaRequestEvent,
      listMediaRequests: async () => ({ mediaRequests: [] }),
      updateRequestState,
    },
    recordActivityEventFn,
    recordAuditEventFn,
  });

  const result = await service.cancelMediaRequest({
    actorUserId: 'user-1',
    mediaRequestId: 'request-1',
  });

  assert.equal(result.cancelledChildCount, 0);
  assert.equal(cancelFanOutChildren.mock.callCount(), 0);
  assert.equal(insertMediaRequestEvent.mock.callCount(), 1);
  assert.equal(insertMediaRequestEvent.mock.calls[0].arguments[0].mediaRequestId, 'request-1');
});

test('listMediaRequests with cursor returns hasMore and nextCursor without calling countMediaRequests', async (t) => {
  const listMediaRequestsStore = t.mock.fn(async () => ({
    mediaRequests: [
      { id: 'req-1', requestState: 'needs_fetch', requestedByUser: { id: 'u-1' }, requestedForUser: { id: 'u-1' } },
    ],
    hasMore: true,
    nextCursor: 'cursor-2',
  }));
  const countMediaRequests = t.mock.fn(async () => {
    throw new Error('Should not be called');
  });

  const service = createLibraryMediaRequestService({
    mediaRequestStore: {
      countMediaRequests,
      listMediaRequests: listMediaRequestsStore,
    },
    mediaRequestFulfillmentService: createLibraryMediaRequestFulfillmentService({
      listImportCandidatesBySourceMediaRequestIds: async () => [],
    }),
  });

  const result = await service.listMediaRequests({ cursor: 'cursor-1' });

  assert.equal(result.mediaRequests.length, 1);
  assert.equal(result.hasMore, true);
  assert.equal(result.nextCursor, 'cursor-2');
  assert.equal('totalCount' in result, false);
  assert.equal(countMediaRequests.mock.callCount(), 0);
  assert.equal(listMediaRequestsStore.mock.calls[0].arguments[0].cursor, 'cursor-1');
});

test('listMediaRequests without cursor returns totalCount from countMediaRequests', async (t) => {
  const listMediaRequestsStore = t.mock.fn(async () => ({
    mediaRequests: [
      { id: 'req-1', requestState: 'needs_fetch', requestedByUser: { id: 'u-1' }, requestedForUser: { id: 'u-1' } },
    ],
  }));
  const countMediaRequests = t.mock.fn(async () => 42);

  const service = createLibraryMediaRequestService({
    mediaRequestStore: {
      countMediaRequests,
      listMediaRequests: listMediaRequestsStore,
    },
    mediaRequestFulfillmentService: createLibraryMediaRequestFulfillmentService({
      listImportCandidatesBySourceMediaRequestIds: async () => [],
    }),
  });

  const result = await service.listMediaRequests({ requestedForUserId: 'u-1' });

  assert.equal(result.mediaRequests.length, 1);
  assert.equal(result.totalCount, 42);
  assert.equal('hasMore' in result, false);
  assert.equal('nextCursor' in result, false);
  assert.equal(countMediaRequests.mock.callCount(), 1);
});

test('reassignMediaRequest rejects a case-only UUID target change before recording any lifecycle writes', async (t) => {
  const targetId = 'a1000000-b100-c100-d100-e10000000000';
  const getAppUserById = t.mock.fn(async () => ({ id: targetId, isDisabled: false }));
  const insertActivityEvent = t.mock.fn(async () => {});
  const service = createLibraryMediaRequestService({
    getAppUserById,
    activityEventStore: { insertActivityEvent },
    mediaRequestStore: { getMediaRequestById: async () => ({ id: 'request-1', requestedForUser: { id: targetId } }) },
  });
  await assert.rejects(service.reassignMediaRequest({ actorUserId: 'admin-1', actorUserRole: 'admin',
    mediaRequestId: 'request-1', newRequestedForUserId: targetId.toUpperCase() }), { code: 'reassignment_noop', status: 409 });
  assert.equal(getAppUserById.mock.callCount(), 0);
  assert.equal(insertActivityEvent.mock.callCount(), 0);
});

test('reassignMediaRequest uses the resolved target identity for alternate PostgreSQL UUID spelling', async (t) => {
  const targetId = 'a1000000-b100-c100-d100-e10000000000';
  const getAppUserById = t.mock.fn(async () => ({ id: targetId, isDisabled: false }));
  const insertActivityEvent = t.mock.fn(async () => {});
  const service = createLibraryMediaRequestService({
    getAppUserById, activityEventStore: { insertActivityEvent },
    mediaRequestStore: { getMediaRequestById: async () => ({ id: 'request-1', requestedForUser: { id: targetId } }) },
  });
  for (const alternateId of [targetId.replaceAll('-', ''), `{${targetId}}`]) {
    await assert.rejects(service.reassignMediaRequest({ actorUserId: 'admin-1', actorUserRole: 'admin',
      mediaRequestId: 'request-1', newRequestedForUserId: alternateId }), { code: 'reassignment_noop', status: 409 });
  }
  assert.equal(getAppUserById.mock.callCount(), 2);
  assert.equal(insertActivityEvent.mock.callCount(), 0);
});

for (const requestKind of ['release', 'external_url']) {
  for (const actorUserRole of ['requester', 'operator']) {
    test(`${actorUserRole} cancellation of their ${requestKind} parent request preserves sibling targets`, async (t) => {
      let requestState = 'needs_fetch';
      const updateRequestState = t.mock.fn(async ({ newState }) => {
        requestState = newState;
        return true;
      });
      const cancelFanOutChildren = t.mock.fn(async () => ['child-1', 'child-2']);
      const insertMediaRequestEvent = t.mock.fn(async () => {});
      const recordAuditEventFn = t.mock.fn(async () => {});
      const service = createLibraryMediaRequestService({
        mediaRequestStore: {
          cancelFanOutChildren,
          getMediaRequestById: async () => ({
            id: 'parent-1',
            fanOutChildCount: 2,
            requestKind,
            requestState,
            requestedByUser: { id: 'admin-1' },
            requestedForUser: { id: 'target-1' },
          }),
          insertMediaRequestEvent,
          updateRequestState,
        },
        recordAuditEventFn,
      });

      const result = await service.cancelMediaRequest({
        actorUserId: 'target-1',
        actorUserRole,
        mediaRequestId: 'parent-1',
      });

      assert.equal(result.requestState, 'cancelled');
      assert.equal(result.cancelledChildCount, 0);
      assert.equal(cancelFanOutChildren.mock.callCount(), 0);
      assert.deepEqual(updateRequestState.mock.calls.map((call) => call.arguments[0]), [{
        mediaRequestId: 'parent-1',
        newState: 'cancelled',
        queryable: requestTransactionClient,
      }]);
      assert.deepEqual(insertMediaRequestEvent.mock.calls.map((call) => call.arguments[0].mediaRequestId), ['parent-1']);
      assert.deepEqual(recordAuditEventFn.mock.calls.map((call) => call.arguments[0].eventType), ['media_request_cancelled']);
    });
  }
}
