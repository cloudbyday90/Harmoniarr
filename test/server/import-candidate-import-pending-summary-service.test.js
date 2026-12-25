import assert from 'node:assert/strict';
import test from 'node:test';
import { createImportCandidateImportPendingSummaryService } from '../../src/server/import-candidates/import-candidate-import-pending-summary-service.js';
import { refuseOperatorTrackFiles } from '../../src/server/metadata/operator-track-file-policy.js';

test('buildImportPendingCandidateSummary resolves import readiness over completed download candidates', async () => {
  const listImportCandidates = async (filters) => ({
    candidates: [
      {
        fileCount: 2,
        folderPath: 'Ready Folder',
        id: 'candidate-ready',
        lockedFileCount: 0,
        normalizedPayload: {
          requestOwnership: {
            sourceRequestedForUserId: filters.requestedForUserId,
          },
        },
        sourceProvider: 'slskd',
        sourceSearchId: 'search-1',
        totalSizeBytes: 2048,
        updatedAt: '2026-04-30T18:00:00.000Z',
        username: 'ready-user',
      },
      {
        fileCount: 1,
        folderPath: 'Warning Folder',
        id: 'candidate-warning',
        lockedFileCount: 0,
        sourceProvider: 'slskd',
        sourceSearchId: 'search-2',
        totalSizeBytes: 1024,
        updatedAt: '2026-04-30T19:00:00.000Z',
        username: 'warning-user',
      },
    ],
    pagination: {
      limit: 25,
      offset: 0,
      total: 2,
    },
  });
  const service = createImportCandidateImportPendingSummaryService({
    listImportCandidates,
    previewImportCandidateApply: async ({ importCandidateId }) => {
      if (importCandidateId === 'candidate-warning') {
        return {
          counts: {
            collisionCount: 0,
            missingSourceCount: 0,
            readyCount: 1,
            stagingPresentCount: 1,
            totalFiles: 1,
          },
          files: [],
          preview: {
          library: {
            previewFolderPath: '/data/music/Warning Folder',
          },
          source: {
            resolutionStrategy: 'downloads_root_relative',
            resolvedFolderPath: '/data/downloads/Warning Folder',
          },
          staging: {
            previewFolderPath: '/data/staging/import-candidates/candidate-warning/Warning Folder',
          },
          validation: {
            blockers: [],
            canPreview: true,
            warnings: [{ code: 'naming_preview_mirrors_candidate', message: 'Naming preview still mirrors the candidate-relative structure.' }],
          },
          },
          summary: {
            status: 'attention',
            message: 'Naming preview still mirrors the candidate-relative structure.',
          },
        };
      }

      return {
        counts: {
          collisionCount: 0,
          missingSourceCount: 0,
          readyCount: 1,
          stagingPresentCount: 1,
          totalFiles: 1,
        },
        files: [],
        preview: {
        library: {
          previewFolderPath: '/data/music/Ready Folder',
        },
        source: {
          resolutionStrategy: 'downloads_root_relative',
          resolvedFolderPath: '/data/downloads/Ready Folder',
        },
        staging: {
          previewFolderPath: '/data/staging/import-candidates/candidate-ready/Ready Folder',
        },
        validation: {
          blockers: [],
          canPreview: true,
          warnings: [],
        },
        },
        summary: {
          status: 'ready',
          message: '1 file is ready for a guarded import apply preview.',
        },
      };
    },
  });

  const summary = await service.buildImportPendingCandidateSummary({
    actorUserId: 'user-7',
    actorUserRole: 'user',
  });

  assert.equal(summary.counts.totalImportPending, 2);
  assert.equal(summary.counts.ready, 1);
  assert.equal(summary.counts.readyWithWarnings, 1);
  assert.equal(summary.summary.status, 'attention');
  assert.equal(summary.importPendingCandidates[0].importStatus.code, 'ready');
  assert.equal(summary.importPendingCandidates[1].importStatus.code, 'ready_with_warnings');
  assert.deepEqual(summary.importPendingCandidates[0].requestOwnership, {
    sourceRequestedForUserId: 'user-7',
  });
});

test('buildImportPendingCandidateSummary returns an empty summary when nothing is import pending', async () => {
  const service = createImportCandidateImportPendingSummaryService({
    listImportCandidates: async () => ({
      candidates: [],
      pagination: {
        limit: 25,
        offset: 0,
        total: 0,
      },
    }),
  });

  const summary = await service.buildImportPendingCandidateSummary();

  assert.equal(summary.counts.totalImportPending, 0);
  assert.equal(summary.summary.status, 'empty');
  assert.deepEqual(summary.importPendingCandidates, []);
});

test('buildImportPendingCandidateSummary uses singular blocked copy for one blocked completed download', async () => {
  const service = createImportCandidateImportPendingSummaryService({
    listImportCandidates: async () => ({
      candidates: [{
        fileCount: 1,
        folderPath: 'Missing Folder',
        id: 'candidate-blocked',
        lockedFileCount: 0,
        sourceProvider: 'slskd',
        sourceSearchId: 'search-blocked',
        totalSizeBytes: 1024,
        updatedAt: '2026-04-30T20:00:00.000Z',
        username: 'blocked-user',
      }],
      pagination: {
        limit: 25,
        offset: 0,
        total: 1,
      },
    }),
    previewImportCandidateApply: async () => ({
      counts: {
        collisionCount: 0,
        missingSourceCount: 1,
        readyCount: 0,
        stagingPresentCount: 0,
        totalFiles: 1,
      },
      files: [],
      preview: {
        library: {
          previewFolderPath: '/data/music/Missing Folder',
        },
        source: {
          resolutionStrategy: 'downloads_root_relative',
          resolvedFolderPath: '/data/downloads/Missing Folder',
        },
        staging: {
          previewFolderPath: '/data/staging/import-candidates/candidate-blocked/Missing Folder',
        },
        validation: {
          blockers: [],
          canPreview: true,
          warnings: [],
        },
      },
      summary: {
        message: '1 file is missing from the resolved source path and block import apply.',
        status: 'blocked',
      },
    }),
  });

  const summary = await service.buildImportPendingCandidateSummary();

  assert.equal(summary.counts.blocked, 1);
  assert.equal(summary.summary.status, 'blocked');
  assert.equal(
    summary.summary.message,
    '1 completed download candidate is blocked and needs operator attention before import apply can proceed.',
  );
});

test('a shared song download that no longer passes its checks is blocked without hiding the others', async () => {
  const candidates = ['refused', 'fine'].map((id) => ({ fileCount: 2, folderPath: id, id, lockedFileCount: 0,
    sourceProvider: 'slskd', sourceSearchId: `search-${id}`, totalSizeBytes: 1024, username: `${id}-user` }));
  const buildService = (error) => createImportCandidateImportPendingSummaryService({
    listImportCandidates: async () => ({ candidates, pagination: { limit: 25, offset: 0, total: 2 } }),
    previewImportCandidateApply: async ({ importCandidateId }) => {
      if (importCandidateId === 'refused') throw error;
      return { counts: { readyCount: 1 }, files: [], preview: null, summary: { message: 'Ready.', status: 'ready' } };
    },
  });

  const summary = await buildService(refuseOperatorTrackFiles()).buildImportPendingCandidateSummary();

  assert.deepEqual(summary.counts, { blocked: 1, ready: 1, readyWithWarnings: 0, totalImportPending: 2 });
  const [refused, fine] = summary.importPendingCandidates;
  assert.equal(fine.importStatus.code, 'ready');
  assert.equal(refused.folderPath, 'refused');
  assert.equal(refused.planning.canPreview, false);
  assert.deepEqual(refused.importStatus, { blockerCode: 'unsafe_add_plan', code: 'blocked',
    message: 'This song download cannot be added yet. The song, its files or the people it is for have changed since it was chosen.' });

  const other = new Error('Database unavailable');
  await assert.rejects(buildService(other).buildImportPendingCandidateSummary(), other);
});
