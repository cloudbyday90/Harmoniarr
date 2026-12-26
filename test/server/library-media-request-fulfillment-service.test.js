import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFallbackMediaRequestFulfillmentStatus,
  buildMediaRequestFulfillmentCounts,
  buildMediaRequestFulfillmentStatus,
  createLibraryMediaRequestFulfillmentService,
} from '../../src/server/library/library-media-request-fulfillment-service.js';

test('buildMediaRequestFulfillmentStatus falls back to request classification when no candidate exists', () => {
  assert.deepEqual(buildFallbackMediaRequestFulfillmentStatus({ requestState: 'already_exists' }), {
    code: 'already_available',
    detail: 'This request already matched imported media.',
    label: 'Already available',
    occurredAt: null,
    tone: 'selected',
  });
  assert.deepEqual(buildMediaRequestFulfillmentStatus({
    importCandidates: [],
    request: { requestState: 'needs_fetch' },
  }), {
    code: 'queued',
    detail: 'Waiting for fetch and discovery follow-up.',
    label: 'Queued',
    occurredAt: null,
    tone: 'held',
  });
});

test('a song found in the library is available even when this person had an earlier failed download', () => {
  const scope = { version: 1, mode: 'tracks', metadataReleaseId: 'release', tracks: [{ metadataTrackId: 'track' }] };
  const status = (lifecycle, requestState = 'already_exists') => buildMediaRequestFulfillmentStatus({
    importCandidates: [{ id: 'old', status: 'failed', normalizedPayload: {}, updatedAt: '2026-12-01T00:00:00.000Z' }],
    request: { id: 'request', requestState, evidence: { operatorArtistReconciliation: { operatorTrackScope: scope }, operatorTrackSourceLifecycle: lifecycle } },
  }).code;
  const found = { version: 1, state: 'retired', importCandidateId: null, scope };
  assert.equal(status(found), 'already_available');
  assert.equal(status({ ...found, state: 'reopened' }, 'needs_fetch'), 'failed');
});
test('createLibraryMediaRequestFulfillmentService promotes the most advanced linked import candidate status', async () => {
  const service = createLibraryMediaRequestFulfillmentService({
    listImportCandidatesBySourceMediaRequestIds: async () => ([
      {
        id: 'candidate-pending',
        normalizedPayload: {
          requestOwnership: {
            sourceMediaRequestId: 'request-1',
          },
        },
        status: 'pending',
        updatedAt: '2026-05-04T10:00:00.000Z',
      },
      {
        id: 'candidate-applied',
        normalizedPayload: {
          requestOwnership: {
            sourceMediaRequestId: 'request-1',
          },
        },
        status: 'applied',
        updatedAt: '2026-05-04T11:00:00.000Z',
      },
      {
        id: 'candidate-import-pending',
        normalizedPayload: {
          requestOwnership: {
            sourceMediaRequestId: 'request-2',
          },
        },
        status: 'import_pending',
        updatedAt: '2026-05-04T12:00:00.000Z',
      },
    ]),
  });

  const enriched = await service.enrichMediaRequests([
    { id: 'request-1', requestState: 'needs_fetch' },
    { id: 'request-2', requestState: 'needs_fetch' },
    { id: 'request-3', requestState: 'needs_review' },
  ]);

  assert.deepEqual(enriched.map((request) => request.fulfillmentStatus), [
    {
      code: 'fulfilled',
      detail: 'Imported media has been applied to the library.',
      importCandidateId: 'candidate-applied',
      importCandidateStatus: 'applied',
      label: 'Fulfilled',
      occurredAt: '2026-05-04T11:00:00.000Z',
      tone: 'selected',
    },
    {
      code: 'import_pending',
      detail: 'Download completed and is waiting for import apply.',
      importCandidateId: 'candidate-import-pending',
      importCandidateStatus: 'import_pending',
      label: 'Import pending',
      occurredAt: '2026-05-04T12:00:00.000Z',
      tone: 'held',
    },
    {
      code: 'under_review',
      detail: 'Needs operator review before fetch can continue.',
      label: 'Needs review',
      occurredAt: null,
      tone: 'held',
    },
  ]);
  assert.deepEqual(buildMediaRequestFulfillmentCounts(enriched), {
    active: 1,
    alreadyAvailable: 0,
    downloading: 0,
    failed: 0,
    fulfilled: 1,
    importPending: 1,
    queued: 0,
    satisfied: 1,
    totalRequests: 3,
    underReview: 1,
  });
});

test('a joined request never says whose request it joined', async () => {
  const service = createLibraryMediaRequestFulfillmentService({
    getMediaRequestById: async () => ({ id: 'request-0', requestedByUser: { id: 'user-ana', username: 'ana' } }),
  });
  const [enriched] = await service.enrichMediaRequests([
    { id: 'request-1', linkedRequestId: 'request-0', requestKind: 'release', requestState: 'needs_fetch' },
  ]);

  assert.deepEqual(Object.keys(enriched.fulfillmentStatus).sort(), ['code', 'detail', 'label', 'occurredAt', 'tone']);
  assert.doesNotMatch(JSON.stringify(enriched), /ana/u);
});

test('everyone who asked for an album follows its shared download, but not one that ended before they asked', async () => {
  const candidate = (id, status, updatedAt, scope = 'discoveryScope') => ({ id, status, updatedAt, normalizedPayload: { [scope]: { metadataReleaseId: 'edition-1' } } });
  const request = (overrides = {}) => ({ id: 'request-1', requestKind: 'release', requestState: 'needs_fetch', createdAt: '2026-12-24T12:00:00.000Z',
    evidence: {}, existingMatch: { releaseId: 'edition-1' }, ...overrides });
  const before = '2026-12-24T11:00:00.000Z';
  const later = '2026-12-24T13:00:00.000Z';
  const tracksOnly = { operatorArtistReconciliation: { operatorTrackScope: { mode: 'tracks' } } };
  for (const [label, candidates, overrides, expected] of [
    ['someone else started the search', [candidate('a', 'downloading', before, 'requestOwnership')], {}, 'downloading'],
    ['a followed artist started the search', [candidate('a', 'import_pending', before)], {}, 'import_pending'],
    ['finished after the request', [candidate('a', 'applied', later)], {}, 'fulfilled'],
    ['finished before the request', [candidate('a', 'applied', before)], {}, 'queued'],
    ['finished before the request was repaired', [candidate('a', 'applied', later)], { evidence: { repairedAt: '2026-12-24T14:00:00.000Z' } }, 'queued'],
    ['the most advanced match wins', [candidate('a', 'failed', later), candidate('b', 'downloading', before)], {}, 'downloading'],
    ['a cancelled request stays cancelled', [candidate('a', 'downloading', before)], { requestState: 'cancelled' }, 'cancelled'],
    ['another album', [candidate('a', 'downloading', before)], { existingMatch: { releaseId: 'edition-2' } }, 'queued'],
    ['a single track', [candidate('a', 'downloading', before)], { requestKind: 'track' }, 'queued'],
    ['selected tracks only', [candidate('a', 'downloading', before)], { evidence: tracksOnly }, 'queued'],
  ]) {
    const service = createLibraryMediaRequestFulfillmentService({ listImportCandidatesByMetadataReleaseIds: async () => candidates });
    const [enriched] = await service.enrichMediaRequests([request(overrides)]);
    assert.equal(enriched.fulfillmentStatus.code, expected, label);
  }
  const owned = (sourceMediaRequestId, status, updatedAt, metadataReleaseId = 'edition-1') => ({ id: 'owned', status, updatedAt,
    normalizedPayload: { requestOwnership: { sourceMediaRequestId, ...(metadataReleaseId ? { metadataReleaseId } : {}) } } });
  const repaired = { evidence: { repairedAt: '2026-12-24T14:00:00.000Z' } };
  for (const [label, ownedCandidate, overrides, expected] of [
    ['its own download', owned('request-1', 'applied', later), {}, 'fulfilled'],
    ['its own download with no album recorded', owned('request-1', 'downloading', later, null), {}, 'downloading'],
    ['its own download of the wrong album', owned('request-1', 'downloading', later, 'edition-9'), {}, 'queued'],
    ['its own download from before a repair', owned('request-1', 'applied', later), repaired, 'queued'],
    ['a linked download that ended before this person asked', owned('request-0', 'applied', before), { linkedRequestId: 'request-0' }, 'queued'],
    ['a linked download in progress', owned('request-0', 'downloading', before), { linkedRequestId: 'request-0' }, 'downloading'],
  ]) {
    const service = createLibraryMediaRequestFulfillmentService({ listImportCandidatesBySourceMediaRequestIds: async () => [ownedCandidate] });
    const [enriched] = await service.enrichMediaRequests([request(overrides)]);
    assert.equal(enriched.fulfillmentStatus.code, expected, label);
  }
});
