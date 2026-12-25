import assert from 'node:assert/strict';
import test from 'node:test';
import { createImportCandidateSelectionSummaryService } from '../../src/server/import-candidates/import-candidate-selection-summary-service.js';
import { refuseOperatorTrackFiles } from '../../src/server/metadata/operator-track-file-policy.js';

test('buildSelectedImportCandidateSummary resolves planning readiness over persisted selected candidates', async () => {
  const listImportCandidates = async (filters) => ({
    candidates: [
      {
        id: 'candidate-ready',
        username: 'ready-user',
        folderPath: 'Ready Folder',
        fileCount: 2,
        lockedFileCount: 0,
        totalSizeBytes: 2048,
        sourceProvider: 'slskd',
        sourceSearchId: 'search-1',
        updatedAt: '2026-04-30T18:00:00.000Z',
        normalizedPayload: {
          requestOwnership: {
            sourceRequestedForUserId: filters.requestedForUserId,
          },
        },
      },
      {
        id: 'candidate-blocked',
        username: 'blocked-user',
        folderPath: 'Blocked Folder',
        fileCount: 1,
        lockedFileCount: 0,
        totalSizeBytes: 1024,
        sourceProvider: 'slskd',
        sourceSearchId: 'search-2',
        updatedAt: '2026-04-30T19:00:00.000Z',
      },
    ],
    pagination: {
      limit: 25,
      offset: 0,
      total: 2,
    },
  });
  const service = createImportCandidateSelectionSummaryService({
    listImportCandidates,
    previewImportCandidate: async ({ importCandidateId }) => {
      if (importCandidateId === 'candidate-blocked') {
        return {
          source: {
            resolutionStrategy: 'unresolved',
            resolvedFolderPath: null,
          },
          staging: {
            previewFolderPath: '/data/staging/import-candidates/candidate-blocked',
          },
          library: {
            previewFolderPath: '/data/music/Blocked Folder',
          },
          validation: {
            canPreview: false,
            blockers: [{ code: 'unmapped', message: 'Explicit path mapping is still required.' }],
            warnings: [],
          },
        };
      }

      return {
        source: {
          resolutionStrategy: 'mapping_absolute_source',
          resolvedFolderPath: '/data/downloads/Ready Folder',
        },
        staging: {
          previewFolderPath: '/data/staging/import-candidates/candidate-ready/Ready Folder',
        },
        library: {
          previewFolderPath: '/data/music/Ready Folder',
        },
        validation: {
          canPreview: true,
          blockers: [],
          warnings: [],
        },
      };
    },
  });

  const summary = await service.buildSelectedImportCandidateSummary({
    actorUserId: 'user-7',
    actorUserRole: 'user',
  });

  assert.equal(summary.counts.totalSelected, 2);
  assert.equal(summary.counts.ready, 1);
  assert.equal(summary.counts.blocked, 1);
  assert.equal(summary.summary.status, 'blocked');
  assert.equal(
    summary.summary.message,
    '1 selected candidate is blocked and needs operator attention before download enqueue can proceed.',
  );
  assert.equal(summary.selectedCandidates[0].executionStatus.code, 'ready');
  assert.equal(summary.selectedCandidates[1].executionStatus.code, 'blocked');
  assert.deepEqual(summary.selectedCandidates[0].requestOwnership, {
    sourceRequestedForUserId: 'user-7',
  });
  assert.equal(summary.selectedCandidates[1].planning.primaryBlocker, 'Explicit path mapping is still required.');
});

test('buildSelectedImportCandidateSummary returns an empty summary when nothing is selected', async () => {
  const service = createImportCandidateSelectionSummaryService({
    listImportCandidates: async () => ({
      candidates: [],
      pagination: {
        limit: 25,
        offset: 0,
        total: 0,
      },
    }),
  });

  const summary = await service.buildSelectedImportCandidateSummary();

  assert.equal(summary.counts.totalSelected, 0);
  assert.equal(summary.summary.status, 'empty');
  assert.deepEqual(summary.selectedCandidates, []);
});

test('buildSelectedImportCandidateSummary scopes a targeted execution summary to its selected candidate', async (t) => {
  const listImportCandidates = t.mock.fn(async () => ({
    candidates: [],
    pagination: { limit: 1, offset: 0, total: 0 },
  }));
  const service = createImportCandidateSelectionSummaryService({ listImportCandidates });

  await service.buildSelectedImportCandidateSummary({ candidateIds: ['candidate-amber'], limit: 1 });

  assert.deepEqual(listImportCandidates.mock.calls[0].arguments, [{
    candidateIds: ['candidate-amber'],
    limit: 1,
    offset: 0,
    requestedForUserId: null,
    status: 'selected',
  }]);
});

test('a song download that no longer passes its checks is blocked without hiding the other selected matches', async () => {
  const candidates = ['refused', 'fine'].map((id) => ({ fileCount: 2, folderPath: id, id, lockedFileCount: 0,
    sourceProvider: 'slskd', sourceSearchId: `search-${id}`, totalSizeBytes: 1024, username: `${id}-user` }));
  const buildService = (error) => createImportCandidateSelectionSummaryService({
    listImportCandidates: async () => ({ candidates, pagination: { limit: 25, offset: 0, total: 2 } }),
    previewImportCandidate: async ({ importCandidateId }) => {
      if (importCandidateId === 'refused') throw error;
      return { validation: { blockers: [], canPreview: true, warnings: [] } };
    },
  });

  const summary = await buildService(refuseOperatorTrackFiles()).buildSelectedImportCandidateSummary();

  assert.deepEqual(summary.counts, { blocked: 1, ready: 1, readyWithWarnings: 0, totalSelected: 2 });
  assert.deepEqual(summary.selectedCandidates[0].executionStatus, { code: 'blocked',
    message: 'This song download cannot start yet. The song, its files or the people it is for have changed since it was chosen.' });
  assert.equal(summary.selectedCandidates[0].planning.canPreview, false);
  assert.equal(summary.selectedCandidates[1].executionStatus.code, 'ready');

  const other = new Error('Database unavailable');
  await assert.rejects(buildService(other).buildSelectedImportCandidateSummary(), other);
});
