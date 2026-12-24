import assert from 'node:assert/strict';
import test from 'node:test';
import { createImportCandidateService } from '../../src/server/import-candidates/import-candidate-service.js';
import {
  buildDiscoverySearchQuery,
  createLibraryDiscoveryDispatchService as buildLibraryDiscoveryDispatchService,
} from '../../src/server/library/library-discovery-dispatch-service.js';

function createLibraryDiscoveryDispatchService(options = {}) {
  return buildLibraryDiscoveryDispatchService({ loadSettingsFn: async () => ({}), ...options });
}

for (const code of ['operation_run_cancelled', 'operation_run_paused', 'operation_run_lease_lost']) {
  test(`discovery propagates ${code} without recording ordinary failure or continuing another query`, async () => {
    const failure = Object.assign(new Error('Interrupted'), { code });
    let claims = 0;
    const service = createLibraryDiscoveryDispatchService({
      libraryDiscoveryRequestStore: {
        claimNextReadyAutomaticDiscoveryRequest: async () => { claims++; return { artistName: 'Artist', releaseTitle: 'Album', metadataReleaseId: 'release' }; },
        recordDiscoverySearchFailure: async () => assert.fail('Interruption is owned by the worker'),
      },
      slskdService: { startSearch: async () => { throw failure; } },
      importCandidateService: { ingestSlskdSearchResponses: async () => assert.fail('Interrupted search cannot ingest') },
    });
    await assert.rejects(service.dispatchReadyDiscoveryRequests(), error => error === failure);
    assert.equal(claims, 1);
  });
}

test('unpublished provider results record dispatch failure without consuming a successful zero-candidate attempt', async (t) => {
  const recordDiscoverySearchFailure = t.mock.fn(async () => {});
  const recordDiscoverySearchSuccess = t.mock.fn(async () => assert.fail('Unpublished results are not successful discovery'));
  const markDiscoveryRequestExhausted = t.mock.fn(async () => assert.fail('Publication delay cannot exhaust no-match attempts'));
  const claimed = [{ artistName: 'Artist', releaseTitle: 'Delayed Search Publication Album', metadataReleaseId: 'release', searchAttemptCount: 2 }];
  const importCandidateService = createImportCandidateService({
    pool: { connect: async () => assert.fail('Unpublished results cannot open a candidate transaction') },
    slskdSearchResponsePollAttempts: 1,
    slskdSearchResponsePollIntervalMs: 0,
    slskdService: {
      getSearchResponses: async () => ({ searchId: 'search', responses: [] }),
      getSearchState: async () => ({ id: 'search', isComplete: true, responseCount: 1, responses: [] }),
    },
  });
  const service = createLibraryDiscoveryDispatchService({
    importCandidateService,
    libraryDiscoveryRequestStore: {
      claimNextReadyAutomaticDiscoveryRequest: async () => claimed.shift() ?? null,
      recordDiscoverySearchFailure, recordDiscoverySearchSuccess, markDiscoveryRequestExhausted,
    },
    slskdService: { startSearch: async () => ({ id: 'search' }) },
  });
  const result = await service.dispatchReadyDiscoveryRequests();
  assert.equal(result.failedCount, 1);
  assert.equal(result.dispatchedCount, 0);
  assert.equal(recordDiscoverySearchFailure.mock.calls[0].arguments[0].errorCode, 'slskd_search_responses_not_ready');
  assert.equal(recordDiscoverySearchSuccess.mock.callCount(), 0);
  assert.equal(markDiscoveryRequestExhausted.mock.callCount(), 0);
});

test('positive scoped discovery uses the owning atomic handoff after awaited readiness and bypasses ordinary selection', async () => {
  for (const ready of [true, false]) {
    const calls = [];
    const prepared = { metadataReleaseId: 'release', context: { profileCode: 'high_quality', qualityOverride: null,
      formatPreferences: { minimumQuality: 'high', preferredFormat: 'any' } }, dispatchedAt: '2026-10-08T12:00:00Z' };
    const service = createLibraryDiscoveryDispatchService({
      musicQueueRecoveryDiscoveryService: {
        claimScopedDiscovery: async () => ({ claimed: { artistName: 'Artist', releaseTitle: 'Release', metadataReleaseId: 'release' }, prepared }),
        assertScopedDiscoveryCurrent: async () => calls.push('guard'), retireScopedDiscovery: async () => assert.fail('Valid scoped handoff cannot retire'),
      },
      getReleaseTracklistExpectationsFn: async () => { calls.push('prepare'); return null; },
      slskdService: { startSearch: async () => { calls.push('search'); return { id: 'new-search' }; } },
      importCandidateService: { ingestSlskdSearchResponses: async () => { calls.push('ingest'); return { candidateCount: 1, fileCount: 1 }; } },
      importCandidateAutoSelectionService: { selectHighConfidenceCandidate: async () => assert.fail('Scoped matches cannot use ordinary selection') },
      importCandidateAutoDownloadRunService: {
        prepareAutomaticDownloadStart: async () => { await Promise.resolve(); calls.push('readiness'); return { ready }; },
        checkAutomaticDownloadReadiness: async () => assert.fail('Scoped readiness must include settings/provider proposal'),
        startDownloadRunAfterAutoSelection: async () => assert.fail('Scoped matches cannot queue an ordinary child'),
      },
      musicQueueRecoveryDiscoveryHandoffService: { finishScopedDiscovery: async (input) => {
        calls.push('handoff'); assert.equal(input.runId, 'own-run'); assert.equal(input.prepared, prepared);
        assert.equal(input.readiness.ready, ready); assert.equal(input.ingestionResult.candidateCount, 1);
        assert.equal(input.successPayload.searchId, 'new-search'); assert.equal(input.successPayload.recoveryRunId, 'own-run');
        return { autoSelection: { selected: ready }, autoDownloadStart: { started: ready, runId: ready ? 'typed-child' : null } };
      } },
      libraryDiscoveryRequestStore: { recordDiscoverySearchSuccess: async () => assert.fail('The scoped owner alone persists success'),
        recordDiscoverySearchFailure: async () => assert.fail('Valid scoped handoff cannot record failure') },
    });
    const result = await service.dispatchReadyDiscoveryRequests({ runId: 'own-run', triggerSource: 'music_queue_fallback_rediscovery' });
    assert.deepEqual(calls, ['prepare', 'guard', 'search', 'ingest', 'readiness', 'handoff']);
    assert.equal(result.dispatchedCount, 1); assert.equal(result.dispatchedSearches[0].autoSelection.selected, ready);
    assert.equal(result.dispatchedSearches[0].autoDownloadStart.started, ready);
  }
});

test('buildDiscoverySearchQuery uses canonical artist, release title, and year', () => {
  assert.equal(buildDiscoverySearchQuery({
    artistName: '  Boards   of Canada ',
    releaseDate: '2002-02-18',
    releaseGroupTitle: 'Geogaddi',
    releaseTitle: ' Geogaddi ',
  }), 'Boards of Canada Geogaddi 2002');
});

test('buildDiscoverySearchQuery relaxes second attempt by removing year and normalizing punctuation', () => {
  assert.equal(buildDiscoverySearchQuery({
    artistName: 'Björk',
    releaseDate: '2001-08-27',
    releaseGroupTitle: 'Vespertine: Live!',
    releaseTitle: null,
    searchAttemptCount: 1,
  }), 'Bjork Vespertine Live');
});

test('buildDiscoverySearchQuery uses guarded title-only fallback on third attempt', () => {
  assert.equal(buildDiscoverySearchQuery({
    artistName: 'Aphex Twin',
    preferredFormat: 'flac',
    releaseDate: '1994-03-07',
    releaseGroupTitle: 'Selected Ambient Works Volume II',
    searchAttemptCount: 2,
  }), 'Selected Ambient Works Volume II FLAC');
});

test('buildDiscoverySearchQuery rejects unsafe title-only and exhausted fallback attempts', () => {
  assert.equal(buildDiscoverySearchQuery({
    artistName: 'Autechre',
    releaseGroupTitle: 'Amber',
    searchAttemptCount: 2,
  }), null);
  assert.equal(buildDiscoverySearchQuery({
    artistName: 'Autechre',
    releaseGroupTitle: 'Tri Repetae',
    searchAttemptCount: 3,
  }), null);
});

test('dispatchReadyDiscoveryRequests claims ready automatic requests, starts searches, and ingests candidates', async (t) => {
  const claimedRequests = [{
    artistName: 'Autechre',
    evidence: {
      sourceMediaRequestId: 'request-1',
      sourceRequestKind: 'release',
      sourceRequestedByUserId: 'admin-1',
      sourceRequestedForUserId: 'user-7',
    },
    metadataReleaseId: 'release-1',
    releaseDate: '2001-04-30',
    releaseGroupTitle: 'Confield',
    releaseTitle: 'Confield',
  }];
  const claimNextReadyAutomaticDiscoveryRequest = t.mock.fn(async () => claimedRequests.shift() ?? null);
  const recordDiscoverySearchFailure = t.mock.fn(async () => {});
  const recordDiscoverySearchSuccess = t.mock.fn(async () => {});
  const startSearch = t.mock.fn(async () => ({
    id: 'search-1',
  }));
  const ingestSlskdSearchResponses = t.mock.fn(async () => ({
    candidateCount: 2,
    fileCount: 5,
  }));
  const now = new Date('2026-04-30T14:00:00.000Z');
  const service = createLibraryDiscoveryDispatchService({
    dispatchBatchSize: 3,
    getNow: () => now,
    importCandidateService: {
      ingestSlskdSearchResponses,
    },
    libraryDiscoveryRequestStore: {
      claimNextReadyAutomaticDiscoveryRequest,
      markDiscoveryRequestExhausted: t.mock.fn(async () => {}),
      recordDiscoverySearchFailure,
      recordDiscoverySearchSuccess,
    },
    slskdService: {
      startSearch,
    },
  });

  const result = await service.dispatchReadyDiscoveryRequests({
    actorUserId: 'user-1',
    requestMetadata: {
      ipAddress: '198.51.100.24',
      userAgent: 'HarmoniarrDiscoveryDispatchTest/1.0',
    },
  });

  assert.equal(claimNextReadyAutomaticDiscoveryRequest.mock.callCount(), 2);
  assert.deepEqual(claimNextReadyAutomaticDiscoveryRequest.mock.calls[0].arguments[0], {
    dispatchedAt: '2026-04-30T14:00:00.000Z',
    nextSearchAfter: '2026-04-30T20:00:00.000Z',
  });
  assert.equal(startSearch.mock.callCount(), 1);
  assert.deepEqual(startSearch.mock.calls[0].arguments[0], {
    query: 'Autechre Confield 2001',
  });
  assert.equal(ingestSlskdSearchResponses.mock.callCount(), 1);
  assert.deepEqual(ingestSlskdSearchResponses.mock.calls[0].arguments[0], {
    actorUserId: 'user-1',
    albumTitle: 'Confield',
    discoveryScope: {
      metadataReleaseId: 'release-1',
    },
    expectedTrackTitles: null,
    expectedTrackCount: null,
    expectedDurationSeconds: null,
    formatPreferences: null,
    musicQueueContext: {
      profileCode: 'lossless_archive',
      qualityOverride: null,
    },
    requestOwnership: {
      metadataArtistId: null,
      metadataReleaseGroupId: null,
      metadataReleaseId: 'release-1',
      sourceMediaRequestId: 'request-1',
      sourceRequestKind: 'release',
      sourceRequestedByUserId: 'admin-1',
      sourceRequestedForUserId: 'user-7',
      sourceType: 'media_request',
    },
    requestMetadata: {
      ipAddress: '198.51.100.24',
      userAgent: 'HarmoniarrDiscoveryDispatchTest/1.0',
    },
    searchId: 'search-1',
  });
  assert.equal(recordDiscoverySearchSuccess.mock.callCount(), 1);
  assert.deepEqual(recordDiscoverySearchSuccess.mock.calls[0].arguments[0], {
    candidateCount: 2,
    fileCount: 5,
    metadataReleaseId: 'release-1',
    searchId: 'search-1',
    searchQuery: 'Autechre Confield 2001',
  });
  assert.equal(recordDiscoverySearchFailure.mock.callCount(), 0);
  assert.deepEqual(result, {
    attemptedCount: 1,
    candidateCount: 2,
    dispatchedCount: 1,
    dispatchedSearches: [{
      candidateCount: 2,
      fileCount: 5,
      metadataReleaseId: 'release-1',
      query: 'Autechre Confield 2001',
      searchId: 'search-1',
    }],
    failedCount: 0,
    failures: [],
    fileCount: 5,
  });
});

test('dispatchReadyDiscoveryRequests does not persist operator ownership for shared monitored discovery', async (t) => {
  const claimedRequests = [{
    artistName: 'Autechre',
    evidence: {
      sourceRequestedByUserId: 'operator-1',
      sourceRequestedForUserId: 'operator-1',
    },
    metadataReleaseId: 'release-1',
    operatorLinks: [
      { appUserId: 'operator-1', wantedReleaseId: 'wanted-1' },
      { appUserId: 'operator-2', wantedReleaseId: 'wanted-2' },
    ],
    releaseDate: '2001-04-30',
    releaseGroupTitle: 'Confield',
    releaseTitle: 'Confield',
    wantedReleaseId: 'wanted-1',
    wantedReleaseIds: ['wanted-1', 'wanted-2'],
  }];
  const ingestSlskdSearchResponses = t.mock.fn(async () => ({
    candidateCount: 1,
    fileCount: 4,
  }));
  const service = createLibraryDiscoveryDispatchService({
    dispatchBatchSize: 1,
    importCandidateService: { ingestSlskdSearchResponses },
    libraryDiscoveryRequestStore: {
      claimNextReadyAutomaticDiscoveryRequest: t.mock.fn(async () => claimedRequests.shift() ?? null),
      markDiscoveryRequestExhausted: t.mock.fn(async () => {}),
      recordDiscoverySearchFailure: t.mock.fn(async () => {}),
      recordDiscoverySearchSuccess: t.mock.fn(async () => {}),
    },
    slskdService: {
      startSearch: t.mock.fn(async () => ({ id: 'search-1' })),
    },
  });

  await service.dispatchReadyDiscoveryRequests();

  assert.equal(
    ingestSlskdSearchResponses.mock.calls[0].arguments[0].requestOwnership,
    null,
    'shared monitored discovery must not persist an operator identity as media-request ownership',
  );
  assert.deepEqual(ingestSlskdSearchResponses.mock.calls[0].arguments[0].discoveryScope, {
    metadataReleaseId: 'release-1',
  });
});

test('dispatchReadyDiscoveryRequests carries the claimed wanted release into automatic candidate context', async (t) => {
  const claimedRequests = [{
    artistName: 'Autechre',
    evidence: {},
    metadataReleaseId: 'release-1',
    releaseDate: '2001-04-30',
    releaseGroupTitle: 'Confield',
    releaseTitle: 'Confield',
    wantedReleaseId: 'wanted-1',
  }];
  const ingestSlskdSearchResponses = t.mock.fn(async () => ({
    candidateCount: 1,
    fileCount: 4,
  }));
  const service = createLibraryDiscoveryDispatchService({
    dispatchBatchSize: 1,
    importCandidateService: { ingestSlskdSearchResponses },
    libraryDiscoveryRequestStore: {
      claimNextReadyAutomaticDiscoveryRequest: t.mock.fn(async () => claimedRequests.shift() ?? null),
      markDiscoveryRequestExhausted: t.mock.fn(async () => {}),
      recordDiscoverySearchFailure: t.mock.fn(async () => {}),
      recordDiscoverySearchSuccess: t.mock.fn(async () => {}),
    },
    slskdService: {
      startSearch: t.mock.fn(async () => ({ id: 'search-1' })),
    },
  });

  await service.dispatchReadyDiscoveryRequests();

  assert.deepEqual(ingestSlskdSearchResponses.mock.calls[0].arguments[0].musicQueueContext, {
    profileCode: 'lossless_archive',
    qualityOverride: null,
    wantedReleaseId: 'wanted-1',
  });
});

test('dispatchReadyDiscoveryRequests honors scoped consent when every lossless requirement permits fallback', async (t) => {
  const claimedRequests = [{
    artistName: 'Autechre',
    evidence: {},
    metadataReleaseId: 'release-1',
    operatorLinks: [
      { appUserId: 'operator-any', wantedReleaseId: 'wanted-any' },
      {
        appUserId: 'operator-lossless',
        qualityOverride: {
          mode: 'allow_fallback_quality',
          wantedReleaseId: 'wanted-lossless',
        },
        wantedReleaseId: 'wanted-lossless',
      },
    ],
    releaseDate: '2001-04-30',
    releaseGroupTitle: 'Confield',
    releaseTitle: 'Confield',
    wantedReleaseId: 'wanted-any',
    wantedReleaseIds: ['wanted-any', 'wanted-lossless'],
  }];
  const getUserPreferencesFn = t.mock.fn(async ({ userId }) => (
    userId === 'operator-lossless'
      ? { minimumQuality: 'lossless', preferredFormat: 'flac' }
      : { minimumQuality: 'any', preferredFormat: 'any' }
  ));
  const ingestSlskdSearchResponses = t.mock.fn(async () => ({
    candidateCount: 1,
    fileCount: 4,
  }));
  const selectHighConfidenceCandidate = t.mock.fn(async () => ({
    attempted: true,
    selected: false,
    skippedReason: 'not_auto_selectable',
  }));
  const startSearch = t.mock.fn(async () => ({ id: 'search-1' }));
  const service = createLibraryDiscoveryDispatchService({
    dispatchBatchSize: 1,
    getUserPreferencesFn,
    importCandidateAutoSelectionService: { selectHighConfidenceCandidate },
    importCandidateService: { ingestSlskdSearchResponses },
    libraryDiscoveryRequestStore: {
      claimNextReadyAutomaticDiscoveryRequest: t.mock.fn(async () => claimedRequests.shift() ?? null),
      markDiscoveryRequestExhausted: t.mock.fn(async () => {}),
      recordDiscoverySearchFailure: t.mock.fn(async () => {}),
      recordDiscoverySearchSuccess: t.mock.fn(async () => {}),
    },
    slskdService: { startSearch },
  });

  await service.dispatchReadyDiscoveryRequests();

  assert.deepEqual(startSearch.mock.calls[0].arguments[0], {
    query: 'Autechre Confield 2001',
  });
  assert.equal(getUserPreferencesFn.mock.callCount(), 2);
  assert.deepEqual(ingestSlskdSearchResponses.mock.calls[0].arguments[0].formatPreferences, {
    minimumQuality: 'high',
    preferredFormat: 'any',
    minimumBitrateKbps: 256,
  });
  assert.deepEqual(ingestSlskdSearchResponses.mock.calls[0].arguments[0].musicQueueContext, {
    profileCode: 'lossless_archive',
    qualityOverride: { mode: 'allow_fallback_quality', wantedReleaseId: 'wanted-lossless' },
    wantedReleaseId: 'wanted-any',
    wantedReleaseIds: ['wanted-any', 'wanted-lossless'],
  });
  assert.deepEqual(selectHighConfidenceCandidate.mock.calls[0].arguments[0], {
    actorUserId: null,
    profileCode: 'lossless_archive',
    qualityOverride: { mode: 'allow_fallback_quality', wantedReleaseId: 'wanted-lossless' },
    requestMetadata: null,
    sourceSearchId: 'search-1',
  });
});

test('dispatchReadyDiscoveryRequests records one Activity event after a provider-recovery search is accepted', async (t) => {
  const callOrder = [];
  const claimedRequests = [{
    artistName: 'Boards of Canada',
    discoveryRequestId: 'discovery-request-1',
    evidence: {
      providerRecoveryPending: {
        pauseCode: 'slskd_unavailable',
        provider: 'slskd',
      },
    },
    metadataReleaseId: 'release-1',
    releaseDate: '2002-02-18',
    releaseGroupTitle: 'Geogaddi',
    releaseTitle: 'Geogaddi',
    wantedReleaseId: 'wanted-1',
  }];
  const recordActivityEventFn = t.mock.fn(async (event) => {
    callOrder.push('activity');
    assert.equal(event.eventType, 'music_queue_search_started');
  });
  const consumeProviderRecoveryPending = t.mock.fn(async ({ discoveryRequestId }) => {
    callOrder.push('consume');
    assert.equal(discoveryRequestId, 'discovery-request-1');
    return {
      markedAt: '2026-07-26T12:00:00.000Z',
      pauseCode: 'slskd_unavailable',
      provider: 'slskd',
      schemaVersion: 1,
    };
  });
  const service = createLibraryDiscoveryDispatchService({
    dispatchBatchSize: 1,
    getNow: () => new Date('2026-07-26T12:05:00.000Z'),
    importCandidateService: {
      ingestSlskdSearchResponses: t.mock.fn(async () => ({ candidateCount: 1, fileCount: 4 })),
    },
    libraryDiscoveryRequestStore: {
      claimNextReadyAutomaticDiscoveryRequest: t.mock.fn(async () => claimedRequests.shift() ?? null),
      consumeProviderRecoveryPending,
      recordDiscoverySearchFailure: t.mock.fn(async () => {}),
      recordDiscoverySearchSuccess: t.mock.fn(async () => {}),
    },
    recordActivityEventFn,
    slskdService: {
      startSearch: t.mock.fn(async () => {
        callOrder.push('search');
        return { id: 'search-1' };
      }),
    },
  });

  await service.dispatchReadyDiscoveryRequests();
  await new Promise((resolve) => {
    setImmediate(resolve);
  });

  assert.deepEqual(callOrder, ['search', 'consume', 'activity']);
  assert.equal(recordActivityEventFn.mock.callCount(), 1);
  assert.deepEqual(recordActivityEventFn.mock.calls[0].arguments[0], {
    entityArtist: 'Boards of Canada',
    entityId: 'wanted-1',
    entityTitle: 'Geogaddi',
    entityType: 'wanted_release',
    eventType: 'music_queue_search_started',
    extraPayload: {
      schemaVersion: 1,
      wantedReleaseId: 'wanted-1',
    },
  });
});

test('dispatchReadyDiscoveryRequests auto-selects high-confidence ingested candidates', async (t) => {
  const claimedRequests = [{
    artistName: 'Autechre',
    evidence: {},
    metadataReleaseId: 'release-1',
    releaseDate: '2001-04-30',
    releaseGroupTitle: 'Confield',
    releaseTitle: 'Confield',
  }];
  const autoSelectionResult = {
    attempted: true,
    candidateCount: 2,
    selected: true,
    selectedCandidateId: 'candidate-1',
    sourceSearchId: 'search-1',
  };
  const selectHighConfidenceCandidate = t.mock.fn(async () => autoSelectionResult);
  const recordDiscoverySearchSuccess = t.mock.fn(async () => {});
  const service = createLibraryDiscoveryDispatchService({
    dispatchBatchSize: 1,
    getNow: () => new Date('2026-04-30T14:00:00.000Z'),
    importCandidateAutoSelectionService: {
      selectHighConfidenceCandidate,
    },
    importCandidateService: {
      ingestSlskdSearchResponses: t.mock.fn(async () => ({
        candidateCount: 2,
        fileCount: 5,
      })),
    },
    libraryDiscoveryRequestStore: {
      claimNextReadyAutomaticDiscoveryRequest: t.mock.fn(async () => claimedRequests.shift() ?? null),
      recordDiscoverySearchFailure: t.mock.fn(async () => {}),
      recordDiscoverySearchSuccess,
    },
    slskdService: {
      startSearch: t.mock.fn(async () => ({ id: 'search-1' })),
    },
  });

  const result = await service.dispatchReadyDiscoveryRequests({
    actorUserId: 'operator-1',
    requestMetadata: {
      ipAddress: '198.51.100.24',
      userAgent: 'DispatchAutoSelectionTest/1.0',
    },
  });

  assert.deepEqual(selectHighConfidenceCandidate.mock.calls[0].arguments[0], {
    actorUserId: 'operator-1',
    profileCode: 'lossless_archive',
    qualityOverride: null,
    requestMetadata: {
      ipAddress: '198.51.100.24',
      userAgent: 'DispatchAutoSelectionTest/1.0',
    },
    sourceSearchId: 'search-1',
  });
  assert.deepEqual(recordDiscoverySearchSuccess.mock.calls[0].arguments[0], {
    autoSelection: autoSelectionResult,
    candidateCount: 2,
    fileCount: 5,
    metadataReleaseId: 'release-1',
    searchId: 'search-1',
    searchQuery: 'Autechre Confield 2001',
  });
  assert.equal(result.dispatchedSearches[0].autoSelection.selectedCandidateId, 'candidate-1');
});

test('dispatchReadyDiscoveryRequests passes release fallback quality override into auto-selection', async (t) => {
  const fallbackOverride = {
    mode: 'allow_fallback_quality',
    wantedReleaseId: 'wanted-1',
  };
  const claimedRequests = [{
    artistName: 'Autechre',
    evidence: {
      musicQueueQualityOverride: fallbackOverride,
      qualityProfile: 'lossless_archive',
    },
    metadataReleaseId: 'release-1',
    releaseDate: '2001-04-30',
    releaseGroupTitle: 'Confield',
    releaseTitle: 'Confield',
  }];
  const selectHighConfidenceCandidate = t.mock.fn(async () => ({
    attempted: true,
    selected: false,
    skippedReason: 'quality_below_minimum',
    sourceSearchId: 'search-1',
  }));
  const service = createLibraryDiscoveryDispatchService({
    dispatchBatchSize: 1,
    importCandidateAutoSelectionService: {
      selectHighConfidenceCandidate,
    },
    importCandidateService: {
      ingestSlskdSearchResponses: t.mock.fn(async () => ({
        candidateCount: 1,
        fileCount: 12,
      })),
    },
    libraryDiscoveryRequestStore: {
      claimNextReadyAutomaticDiscoveryRequest: t.mock.fn(async () => claimedRequests.shift() ?? null),
      recordDiscoverySearchFailure: t.mock.fn(async () => {}),
      recordDiscoverySearchSuccess: t.mock.fn(async () => {}),
    },
    slskdService: {
      startSearch: t.mock.fn(async () => ({ id: 'search-1' })),
    },
  });

  await service.dispatchReadyDiscoveryRequests({ actorUserId: 'operator-1' });

  assert.deepEqual(selectHighConfidenceCandidate.mock.calls[0].arguments[0], {
    actorUserId: 'operator-1',
    profileCode: 'lossless_archive',
    qualityOverride: fallbackOverride,
    requestMetadata: null,
    sourceSearchId: 'search-1',
  });
});

test('dispatchReadyDiscoveryRequests starts download run after high-confidence auto-selection', async (t) => {
  const claimedRequests = [{
    artistName: 'Autechre',
    evidence: {},
    metadataReleaseId: 'release-1',
    releaseDate: '2001-04-30',
    releaseGroupTitle: 'Confield',
    releaseTitle: 'Confield',
  }];
  const autoSelectionResult = {
    attempted: true,
    candidateCount: 2,
    selected: true,
    selectedCandidateId: 'candidate-1',
    sourceSearchId: 'search-1',
  };
  const autoDownloadStartResult = {
    attempted: true,
    runId: 'run-1',
    selectedCandidateId: 'candidate-1',
    sourceSearchId: 'search-1',
    started: true,
    triggerSource: 'auto_selection',
  };
  const startDownloadRunAfterAutoSelection = t.mock.fn(async () => autoDownloadStartResult);
  const recordDiscoverySearchSuccess = t.mock.fn(async () => {});
  const requestMetadata = {
    ipAddress: '198.51.100.24',
    userAgent: 'DispatchAutoDownloadTest/1.0',
  };
  const service = createLibraryDiscoveryDispatchService({
    dispatchBatchSize: 1,
    getNow: () => new Date('2026-04-30T14:00:00.000Z'),
    importCandidateAutoDownloadRunService: {
      startDownloadRunAfterAutoSelection,
    },
    importCandidateAutoSelectionService: {
      selectHighConfidenceCandidate: t.mock.fn(async () => autoSelectionResult),
    },
    importCandidateService: {
      ingestSlskdSearchResponses: t.mock.fn(async () => ({
        candidateCount: 2,
        fileCount: 5,
      })),
    },
    libraryDiscoveryRequestStore: {
      claimNextReadyAutomaticDiscoveryRequest: t.mock.fn(async () => claimedRequests.shift() ?? null),
      recordDiscoverySearchFailure: t.mock.fn(async () => {}),
      recordDiscoverySearchSuccess,
    },
    slskdService: {
      startSearch: t.mock.fn(async () => ({ id: 'search-1' })),
    },
  });

  const result = await service.dispatchReadyDiscoveryRequests({
    actorUserId: 'operator-1',
    requestMetadata,
  });

  assert.deepEqual(startDownloadRunAfterAutoSelection.mock.calls[0].arguments[0], {
    actorUserId: 'operator-1',
    autoSelectionResult,
    requestMetadata,
    sourceSearchId: 'search-1',
  });
  assert.deepEqual(recordDiscoverySearchSuccess.mock.calls[0].arguments[0], {
    autoDownloadStart: autoDownloadStartResult,
    autoSelection: autoSelectionResult,
    candidateCount: 2,
    fileCount: 5,
    metadataReleaseId: 'release-1',
    searchId: 'search-1',
    searchQuery: 'Autechre Confield 2001',
  });
  assert.equal(result.dispatchedSearches[0].autoDownloadStart.runId, 'run-1');
});

test('dispatchReadyDiscoveryRequests preserves candidates but defers automatic selection until folders are ready', async (t) => {
  const claimedRequests = [{
    artistName: 'Autechre',
    evidence: {},
    metadataReleaseId: 'release-1',
    releaseDate: '2001-04-30',
    releaseGroupTitle: 'Confield',
    releaseTitle: 'Confield',
  }];
  const selectHighConfidenceCandidate = t.mock.fn(async () => {
    throw new Error('automatic selection must wait for folder setup');
  });
  const startDownloadRunAfterAutoSelection = t.mock.fn(async () => {
    throw new Error('automatic download start must wait for folder setup');
  });
  const recordDiscoverySearchSuccess = t.mock.fn(async () => {});
  const readiness = {
    message: 'Finish folder setup before Harmoniarr can start downloads automatically.',
    ready: false,
    setupReason: 'missing_download_folder',
  };
  const service = createLibraryDiscoveryDispatchService({
    dispatchBatchSize: 1,
    importCandidateAutoDownloadRunService: {
      checkAutomaticDownloadReadiness: t.mock.fn(async () => readiness),
      startDownloadRunAfterAutoSelection,
    },
    importCandidateAutoSelectionService: { selectHighConfidenceCandidate },
    importCandidateService: {
      ingestSlskdSearchResponses: t.mock.fn(async () => ({
        candidateCount: 2,
        fileCount: 5,
      })),
    },
    libraryDiscoveryRequestStore: {
      claimNextReadyAutomaticDiscoveryRequest: t.mock.fn(async () => claimedRequests.shift() ?? null),
      recordDiscoverySearchFailure: t.mock.fn(async () => {}),
      recordDiscoverySearchSuccess,
    },
    slskdService: {
      startSearch: t.mock.fn(async () => ({ id: 'search-1' })),
    },
  });

  const result = await service.dispatchReadyDiscoveryRequests();

  assert.equal(selectHighConfidenceCandidate.mock.callCount(), 0);
  assert.equal(startDownloadRunAfterAutoSelection.mock.callCount(), 0);
  assert.deepEqual(recordDiscoverySearchSuccess.mock.calls[0].arguments[0], {
    autoDownloadReadiness: readiness,
    candidateCount: 2,
    fileCount: 5,
    metadataReleaseId: 'release-1',
    searchId: 'search-1',
    searchQuery: 'Autechre Confield 2001',
  });
  assert.deepEqual(result.dispatchedSearches[0].autoDownloadReadiness, readiness);
});

test('dispatchReadyDiscoveryRequests threads release tracklist expectations into ingestion', async (t) => {
  const claimedRequests = [{
    metadataReleaseId: 'release-9',
    artistName: 'Autechre',
    releaseDate: '2001-04-30',
    releaseGroupTitle: 'Confield',
    releaseTitle: 'Confield',
  }];
  const claimNextReadyAutomaticDiscoveryRequest = t.mock.fn(async () => claimedRequests.shift() ?? null);
  const startSearch = t.mock.fn(async () => ({ id: 'search-9' }));
  const ingestSlskdSearchResponses = t.mock.fn(async () => ({ candidateCount: 1, fileCount: 3 }));
  const getReleaseTracklistExpectationsFn = t.mock.fn(async () => ({
    expectedTrackTitles: ['VI Scose Poise', 'Cfern'],
    expectedTrackCount: 2,
    expectedDurationSeconds: 480,
  }));
  const now = new Date('2026-04-30T14:00:00.000Z');
  const service = createLibraryDiscoveryDispatchService({
    dispatchBatchSize: 3,
    getNow: () => now,
    getReleaseTracklistExpectationsFn,
    importCandidateService: { ingestSlskdSearchResponses },
    libraryDiscoveryRequestStore: {
      claimNextReadyAutomaticDiscoveryRequest,
      markDiscoveryRequestExhausted: t.mock.fn(async () => {}),
      recordDiscoverySearchFailure: t.mock.fn(async () => {}),
      recordDiscoverySearchSuccess: t.mock.fn(async () => {}),
    },
    slskdService: { startSearch },
  });

  await service.dispatchReadyDiscoveryRequests({ actorUserId: 'user-1', requestMetadata: {} });

  assert.equal(getReleaseTracklistExpectationsFn.mock.callCount(), 1);
  assert.deepEqual(getReleaseTracklistExpectationsFn.mock.calls[0].arguments[0], {
    metadataReleaseId: 'release-9',
  });
  const ingestArgs = ingestSlskdSearchResponses.mock.calls[0].arguments[0];
  assert.deepEqual(ingestArgs.expectedTrackTitles, ['VI Scose Poise', 'Cfern']);
  assert.equal(ingestArgs.expectedTrackCount, 2);
  assert.equal(ingestArgs.expectedDurationSeconds, 480);
  assert.equal(ingestArgs.albumTitle, 'Confield');
});

test('dispatchReadyDiscoveryRequests still ingests when tracklist expectations lookup fails', async (t) => {
  const claimedRequests = [{
    metadataReleaseId: 'release-9',
    artistName: 'Autechre',
    releaseDate: '2001-04-30',
    releaseGroupTitle: 'Confield',
    releaseTitle: 'Confield',
  }];
  const ingestSlskdSearchResponses = t.mock.fn(async () => ({ candidateCount: 1, fileCount: 3 }));
  const getReleaseTracklistExpectationsFn = t.mock.fn(async () => {
    throw new Error('lookup failed');
  });
  const service = createLibraryDiscoveryDispatchService({
    dispatchBatchSize: 3,
    getNow: () => new Date('2026-04-30T14:00:00.000Z'),
    getReleaseTracklistExpectationsFn,
    importCandidateService: { ingestSlskdSearchResponses },
    libraryDiscoveryRequestStore: {
      claimNextReadyAutomaticDiscoveryRequest: t.mock.fn(async () => claimedRequests.shift() ?? null),
      markDiscoveryRequestExhausted: t.mock.fn(async () => {}),
      recordDiscoverySearchFailure: t.mock.fn(async () => {}),
      recordDiscoverySearchSuccess: t.mock.fn(async () => {}),
    },
    slskdService: { startSearch: t.mock.fn(async () => ({ id: 'search-9' })) },
  });

  await service.dispatchReadyDiscoveryRequests({ actorUserId: 'user-1', requestMetadata: {} });

  assert.equal(ingestSlskdSearchResponses.mock.callCount(), 1);
  const ingestArgs = ingestSlskdSearchResponses.mock.calls[0].arguments[0];
  assert.equal(ingestArgs.expectedTrackTitles, null);
  assert.equal(ingestArgs.expectedTrackCount, null);
});

test('buildDiscoverySearchQuery appends FLAC when preferredFormat is flac', () => {
  assert.equal(buildDiscoverySearchQuery({
    artistName: 'Aphex Twin',
    preferredFormat: 'flac',
    releaseDate: '2001-10-22',
    releaseGroupTitle: 'Drukqs',
    releaseTitle: 'Drukqs',
  }), 'Aphex Twin Drukqs 2001 FLAC');
});

test('buildDiscoverySearchQuery appends 320 when preferredFormat is mp3_320', () => {
  assert.equal(buildDiscoverySearchQuery({
    artistName: 'Aphex Twin',
    preferredFormat: 'mp3_320',
    releaseDate: '2001-10-22',
    releaseGroupTitle: 'Drukqs',
  }), 'Aphex Twin Drukqs 2001 320');
});

test('buildDiscoverySearchQuery does not append format when preferredFormat is any', () => {
  assert.equal(buildDiscoverySearchQuery({
    artistName: 'Aphex Twin',
    preferredFormat: 'any',
    releaseDate: '2001-10-22',
    releaseGroupTitle: 'Drukqs',
  }), 'Aphex Twin Drukqs 2001');
});

test('buildDiscoverySearchQuery does not append format when preferredFormat is null', () => {
  assert.equal(buildDiscoverySearchQuery({
    artistName: 'Aphex Twin',
    releaseDate: '2001-10-22',
    releaseGroupTitle: 'Drukqs',
  }), 'Aphex Twin Drukqs 2001');
});

test('dispatchReadyDiscoveryRequests looks up user preferences and passes them to query and ingestion', async (t) => {
  const claimedRequests = [{
    artistName: 'Autechre',
    evidence: {
      sourceMediaRequestId: 'request-1',
      sourceRequestKind: 'release',
      sourceRequestedByUserId: 'admin-1',
      sourceRequestedForUserId: 'user-7',
    },
    metadataReleaseId: 'release-1',
    releaseDate: '2001-04-30',
    releaseGroupTitle: 'Confield',
    releaseTitle: 'Confield',
  }];
  const claimNextReadyAutomaticDiscoveryRequest = t.mock.fn(async () => claimedRequests.shift() ?? null);
  const recordDiscoverySearchSuccess = t.mock.fn(async () => {});
  const startSearch = t.mock.fn(async () => ({ id: 'search-1' }));
  const ingestSlskdSearchResponses = t.mock.fn(async () => ({
    candidateCount: 1,
    fileCount: 3,
  }));
  const getUserPreferencesFn = t.mock.fn(async () => ({
    preferredFormat: 'flac',
    minimumQuality: 'lossless',
  }));

  const service = createLibraryDiscoveryDispatchService({
    dispatchBatchSize: 3,
    getNow: () => new Date('2026-04-30T14:00:00.000Z'),
    getUserPreferencesFn,
    importCandidateService: { ingestSlskdSearchResponses },
    libraryDiscoveryRequestStore: {
      claimNextReadyAutomaticDiscoveryRequest,
      markDiscoveryRequestExhausted: t.mock.fn(async () => {}),
      recordDiscoverySearchFailure: t.mock.fn(async () => {}),
      recordDiscoverySearchSuccess,
    },
    slskdService: { startSearch },
  });

  await service.dispatchReadyDiscoveryRequests();

  assert.equal(getUserPreferencesFn.mock.callCount(), 1);
  assert.deepEqual(getUserPreferencesFn.mock.calls[0].arguments[0], { userId: 'user-7' });

  assert.equal(startSearch.mock.callCount(), 1);
  assert.equal(startSearch.mock.calls[0].arguments[0].query, 'Autechre Confield 2001 FLAC');

  assert.equal(ingestSlskdSearchResponses.mock.callCount(), 1);
  assert.deepEqual(ingestSlskdSearchResponses.mock.calls[0].arguments[0].formatPreferences, {
    preferredFormat: 'flac',
    minimumQuality: 'lossless',
  });
});

test('dispatchReadyDiscoveryRequests continues when getUserPreferencesFn throws', async (t) => {
  const claimedRequests = [{
    artistName: 'Autechre',
    evidence: {
      sourceMediaRequestId: 'request-1',
      sourceRequestedByUserId: 'admin-1',
    },
    metadataReleaseId: 'release-1',
    releaseDate: '2001-04-30',
    releaseGroupTitle: 'Confield',
    releaseTitle: 'Confield',
  }];
  const claimNextReadyAutomaticDiscoveryRequest = t.mock.fn(async () => claimedRequests.shift() ?? null);
  const recordDiscoverySearchSuccess = t.mock.fn(async () => {});
  const startSearch = t.mock.fn(async () => ({ id: 'search-1' }));
  const ingestSlskdSearchResponses = t.mock.fn(async () => ({
    candidateCount: 0,
    fileCount: 0,
    ingestionDiagnostics: {
      provider: 'slskd',
      reasonCodes: ['no_provider_responses'],
      responseCount: 0,
    },
  }));
  const getUserPreferencesFn = t.mock.fn(async () => { throw new Error('DB unavailable'); });

  const service = createLibraryDiscoveryDispatchService({
    dispatchBatchSize: 3,
    getNow: () => new Date('2026-04-30T14:00:00.000Z'),
    getUserPreferencesFn,
    importCandidateService: { ingestSlskdSearchResponses },
    libraryDiscoveryRequestStore: {
      claimNextReadyAutomaticDiscoveryRequest,
      recordDiscoverySearchFailure: t.mock.fn(async () => {}),
      recordDiscoverySearchSuccess,
    },
    slskdService: { startSearch },
  });

  await service.dispatchReadyDiscoveryRequests();

  assert.equal(startSearch.mock.callCount(), 1);
  assert.equal(startSearch.mock.calls[0].arguments[0].query, 'Autechre Confield 2001');
  assert.equal(ingestSlskdSearchResponses.mock.calls[0].arguments[0].formatPreferences, null);
  assert.deepEqual(recordDiscoverySearchSuccess.mock.calls[0].arguments[0], {
    candidateCount: 0,
    fileCount: 0,
    ingestionDiagnostics: {
      provider: 'slskd',
      reasonCodes: ['no_provider_responses'],
      responseCount: 0,
    },
    metadataReleaseId: 'release-1',
    nextSearchAfter: '2026-04-30T20:00:00.000Z',
    searchAttemptCount: 1,
    searchId: 'search-1',
    searchQuery: 'Autechre Confield 2001',
  });
});

test('dispatchReadyDiscoveryRequests schedules faster fallback after a zero-candidate second attempt', async (t) => {
  const claimedRequests = [{
    artistName: 'Björk',
    evidence: {},
    metadataReleaseId: 'release-vespertine',
    releaseDate: '2001-08-27',
    releaseGroupTitle: 'Vespertine: Live!',
    releaseTitle: null,
    searchAttemptCount: 1,
  }];
  const claimNextReadyAutomaticDiscoveryRequest = t.mock.fn(async () => claimedRequests.shift() ?? null);
  const recordDiscoverySearchSuccess = t.mock.fn(async () => {});
  const startSearch = t.mock.fn(async () => ({ id: 'search-fallback' }));

  const service = createLibraryDiscoveryDispatchService({
    dispatchBatchSize: 1,
    fallbackCooldownMs: 2 * 60 * 60 * 1000,
    getNow: () => new Date('2026-04-30T14:00:00.000Z'),
    importCandidateService: {
      ingestSlskdSearchResponses: t.mock.fn(async () => ({
        candidateCount: 0,
        fileCount: 0,
      })),
    },
    libraryDiscoveryRequestStore: {
      claimNextReadyAutomaticDiscoveryRequest,
      markDiscoveryRequestExhausted: t.mock.fn(async () => {}),
      recordDiscoverySearchFailure: t.mock.fn(async () => {}),
      recordDiscoverySearchSuccess,
    },
    slskdService: { startSearch },
  });

  await service.dispatchReadyDiscoveryRequests();

  assert.equal(startSearch.mock.calls[0].arguments[0].query, 'Bjork Vespertine Live');
  assert.deepEqual(recordDiscoverySearchSuccess.mock.calls[0].arguments[0], {
    candidateCount: 0,
    fileCount: 0,
    metadataReleaseId: 'release-vespertine',
    nextSearchAfter: '2026-04-30T16:00:00.000Z',
    searchAttemptCount: 2,
    searchId: 'search-fallback',
    searchQuery: 'Bjork Vespertine Live',
  });
});

test('dispatchReadyDiscoveryRequests exhausts after a zero-candidate third attempt', async (t) => {
  const claimedRequests = [{
    artistName: 'Aphex Twin',
    evidence: {},
    metadataReleaseId: 'release-saw2',
    releaseDate: '1994-03-07',
    releaseGroupTitle: 'Selected Ambient Works Volume II',
    releaseTitle: null,
    searchAttemptCount: 2,
  }];
  const claimNextReadyAutomaticDiscoveryRequest = t.mock.fn(async () => claimedRequests.shift() ?? null);
  const markDiscoveryRequestExhausted = t.mock.fn(async () => {});
  const onDiscoveryRequestExhaustedFn = t.mock.fn(async () => {});
  const recordDiscoverySearchSuccess = t.mock.fn(async () => {});
  const startSearch = t.mock.fn(async () => ({ id: 'search-title-only' }));

  const service = createLibraryDiscoveryDispatchService({
    dispatchBatchSize: 1,
    getNow: () => new Date('2026-04-30T14:00:00.000Z'),
    importCandidateService: {
      ingestSlskdSearchResponses: t.mock.fn(async () => ({
        candidateCount: 0,
        fileCount: 0,
      })),
    },
    libraryDiscoveryRequestStore: {
      claimNextReadyAutomaticDiscoveryRequest,
      markDiscoveryRequestExhausted,
      recordDiscoverySearchFailure: t.mock.fn(async () => {}),
      recordDiscoverySearchSuccess,
    },
    onDiscoveryRequestExhaustedFn,
    slskdService: { startSearch },
  });

  await service.dispatchReadyDiscoveryRequests();

  assert.equal(startSearch.mock.calls[0].arguments[0].query, 'Selected Ambient Works Volume II');
  assert.deepEqual(recordDiscoverySearchSuccess.mock.calls[0].arguments[0], {
    candidateCount: 0,
    fileCount: 0,
    metadataReleaseId: 'release-saw2',
    nextSearchAfter: null,
    searchAttemptCount: 3,
    searchId: 'search-title-only',
    searchQuery: 'Selected Ambient Works Volume II',
  });
  assert.deepEqual(markDiscoveryRequestExhausted.mock.calls[0].arguments[0], {
    metadataReleaseId: 'release-saw2',
    reasonCode: 'discovery_search_attempts_exhausted',
    searchAttemptCount: 3,
    searchQuery: 'Selected Ambient Works Volume II',
  });
  assert.equal(onDiscoveryRequestExhaustedFn.mock.callCount(), 1);
});

test('dispatchReadyDiscoveryRequests marks already-exhausted automatic requests without starting a search', async (t) => {
  const claimedRequests = [{
    artistName: 'Autechre',
    evidence: {},
    metadataReleaseId: 'release-exhausted',
    releaseGroupTitle: 'Amber',
    searchAttemptCount: 3,
  }];
  const markDiscoveryRequestExhausted = t.mock.fn(async () => {});
  const startSearch = t.mock.fn(async () => {
    throw new Error('search should not start');
  });

  const service = createLibraryDiscoveryDispatchService({
    dispatchBatchSize: 1,
    importCandidateService: {
      ingestSlskdSearchResponses: t.mock.fn(async () => ({ candidateCount: 0, fileCount: 0 })),
    },
    libraryDiscoveryRequestStore: {
      claimNextReadyAutomaticDiscoveryRequest: t.mock.fn(async () => claimedRequests.shift() ?? null),
      markDiscoveryRequestExhausted,
      recordDiscoverySearchFailure: t.mock.fn(async () => {}),
      recordDiscoverySearchSuccess: t.mock.fn(async () => {}),
    },
    slskdService: { startSearch },
  });

  const result = await service.dispatchReadyDiscoveryRequests();

  assert.equal(startSearch.mock.callCount(), 0);
  assert.equal(markDiscoveryRequestExhausted.mock.callCount(), 1);
  assert.equal(result.failedCount, 1);
  assert.equal(result.failures[0].code, 'discovery_search_attempts_exhausted');
});

test('dispatchReadyDiscoveryRequests records failures without failing the whole batch', async (t) => {
  const claimedRequests = [{
    artistName: 'Telefon Tel Aviv',
    metadataReleaseId: 'release-9',
    releaseDate: '2001-08-07',
    releaseGroupTitle: 'Fahrenheit Fair Enough',
    releaseTitle: 'Fahrenheit Fair Enough',
  }];
  const claimNextReadyAutomaticDiscoveryRequest = t.mock.fn(async () => claimedRequests.shift() ?? null);
  const recordDiscoverySearchFailure = t.mock.fn(async () => {});
  const recordDiscoverySearchSuccess = t.mock.fn(async () => {});
  const startSearch = t.mock.fn(async () => {
    const error = new Error('slskd is temporarily unavailable');
    error.code = 'slskd_unavailable';
    throw error;
  });
  const service = createLibraryDiscoveryDispatchService({
    getNow: () => new Date('2026-04-30T14:00:00.000Z'),
    importCandidateService: {
      ingestSlskdSearchResponses: t.mock.fn(async () => ({
        candidateCount: 0,
        fileCount: 0,
      })),
    },
    libraryDiscoveryRequestStore: {
      claimNextReadyAutomaticDiscoveryRequest,
      recordDiscoverySearchFailure,
      recordDiscoverySearchSuccess,
    },
    slskdService: {
      startSearch,
    },
  });

  const result = await service.dispatchReadyDiscoveryRequests();

  assert.equal(recordDiscoverySearchSuccess.mock.callCount(), 0);
  assert.equal(recordDiscoverySearchFailure.mock.callCount(), 1);
  assert.deepEqual(recordDiscoverySearchFailure.mock.calls[0].arguments[0], {
    errorCode: 'slskd_unavailable',
    errorMessage: 'slskd is temporarily unavailable',
    metadataReleaseId: 'release-9',
    searchQuery: 'Telefon Tel Aviv Fahrenheit Fair Enough 2001',
  });
  assert.deepEqual(result, {
    attemptedCount: 1,
    candidateCount: 0,
    dispatchedCount: 0,
    dispatchedSearches: [],
    failedCount: 1,
    failures: [{
      code: 'slskd_unavailable',
      message: 'slskd is temporarily unavailable',
      metadataReleaseId: 'release-9',
    }],
    fileCount: 0,
  });
});

test('dispatchReadyDiscoveryRequests runs per-track fallback on album exhaustion when enabled', async (t) => {
  const claimedRequests = [{
    artistName: 'Aphex Twin',
    evidence: {},
    metadataReleaseId: 'release-rdj',
    releaseDate: '1996-11-04',
    releaseGroupTitle: 'Richard D. James Album',
    releaseTitle: 'Richard D. James Album',
    searchAttemptCount: 2,
  }];
  const claimNextReadyAutomaticDiscoveryRequest = t.mock.fn(async () => claimedRequests.shift() ?? null);
  const markDiscoveryRequestExhausted = t.mock.fn(async () => {});
  const onDiscoveryRequestExhaustedFn = t.mock.fn(async () => {});
  const recordDiscoverySearchSuccess = t.mock.fn(async () => {});
  const startSearch = t.mock.fn(async () => ({ id: `search-${startSearch.mock.callCount()}` }));
  const ingestSlskdSearchResponses = t.mock.fn(async ({ expectedTrackTitles }) => (
    expectedTrackTitles?.length === 1
      ? { candidateCount: 1, fileCount: 3 }
      : { candidateCount: 0, fileCount: 0 }
  ));

  const service = createLibraryDiscoveryDispatchService({
    dispatchBatchSize: 1,
    enableTrackFallback: true,
    getNow: () => new Date('2026-04-30T14:00:00.000Z'),
    getReleaseTracklistExpectationsFn: t.mock.fn(async () => ({
      expectedTrackTitles: ['4', 'Cornish Acid', 'Peek 824545201'],
      expectedTrackCount: 3,
    })),
    importCandidateService: { ingestSlskdSearchResponses },
    libraryDiscoveryRequestStore: {
      claimNextReadyAutomaticDiscoveryRequest,
      markDiscoveryRequestExhausted,
      recordDiscoverySearchFailure: t.mock.fn(async () => {}),
      recordDiscoverySearchSuccess,
    },
    onDiscoveryRequestExhaustedFn,
    slskdService: { startSearch },
  });

  const result = await service.dispatchReadyDiscoveryRequests();

  // 1 album-level search + 2 per-track searches (the single-char "4" title is skipped as unsafe).
  assert.equal(startSearch.mock.callCount(), 3);
  assert.equal(result.candidateCount, 2);
  assert.equal(result.fileCount, 6);
  assert.equal(result.dispatchedSearches.filter((entry) => entry.mode === 'track_fallback').length, 2);
  assert.equal(markDiscoveryRequestExhausted.mock.calls[0].arguments[0].reasonCode, 'discovery_track_fallback_exhausted');
  assert.equal(onDiscoveryRequestExhaustedFn.mock.calls[0].arguments[0].reasonCode, 'discovery_track_fallback_exhausted');
});

test('dispatchReadyDiscoveryRequests skips per-track fallback when disabled by default', async (t) => {
  const claimedRequests = [{
    artistName: 'Aphex Twin',
    evidence: {},
    metadataReleaseId: 'release-rdj',
    releaseDate: '1996-11-04',
    releaseGroupTitle: 'Richard D. James Album',
    releaseTitle: 'Richard D. James Album',
    searchAttemptCount: 2,
  }];
  const claimNextReadyAutomaticDiscoveryRequest = t.mock.fn(async () => claimedRequests.shift() ?? null);
  const markDiscoveryRequestExhausted = t.mock.fn(async () => {});
  const startSearch = t.mock.fn(async () => ({ id: 'search-album' }));

  const service = createLibraryDiscoveryDispatchService({
    dispatchBatchSize: 1,
    getNow: () => new Date('2026-04-30T14:00:00.000Z'),
    getReleaseTracklistExpectationsFn: t.mock.fn(async () => ({
      expectedTrackTitles: ['Cornish Acid', 'Peek 824545201'],
      expectedTrackCount: 2,
    })),
    importCandidateService: {
      ingestSlskdSearchResponses: t.mock.fn(async () => ({ candidateCount: 0, fileCount: 0 })),
    },
    libraryDiscoveryRequestStore: {
      claimNextReadyAutomaticDiscoveryRequest,
      markDiscoveryRequestExhausted,
      recordDiscoverySearchFailure: t.mock.fn(async () => {}),
      recordDiscoverySearchSuccess: t.mock.fn(async () => {}),
    },
    slskdService: { startSearch },
  });

  await service.dispatchReadyDiscoveryRequests();

  assert.equal(startSearch.mock.callCount(), 1);
  assert.equal(markDiscoveryRequestExhausted.mock.calls[0].arguments[0].reasonCode, 'discovery_search_attempts_exhausted');
});

test('a requested album that a followed artist already wants belongs to the people following it', async (t) => {
  for (const [requesterId, isFollower] of [['requester-1', false], ['operator-2', true]]) {
    const claimedRequests = [{
      artistName: 'Autechre',
      evidence: { sourceMediaRequestId: 'request-1', sourceRequestedByUserId: requesterId, sourceRequestedForUserId: requesterId },
      metadataReleaseId: 'release-1',
      operatorLinks: [{ appUserId: 'operator-1', wantedReleaseId: 'wanted-1' }, { appUserId: 'operator-2', wantedReleaseId: 'wanted-2' }],
      releaseTitle: 'Confield',
    }];
    const ingestSlskdSearchResponses = t.mock.fn(async () => ({ candidateCount: 1, fileCount: 4 }));
    const service = createLibraryDiscoveryDispatchService({
      dispatchBatchSize: 1,
      importCandidateService: { ingestSlskdSearchResponses },
      libraryDiscoveryRequestStore: {
        claimNextReadyAutomaticDiscoveryRequest: async () => claimedRequests.shift() ?? null,
        recordDiscoverySearchSuccess: async () => {},
      },
      slskdService: { startSearch: async () => ({ id: 'search-1' }) },
    });
    await service.dispatchReadyDiscoveryRequests();
    const ingested = ingestSlskdSearchResponses.mock.calls[0].arguments[0];
    assert.equal(ingested.requestOwnership?.sourceMediaRequestId, isFollower ? 'request-1' : undefined);
    assert.deepEqual(ingested.discoveryScope, { metadataReleaseId: 'release-1' });
  }
});
