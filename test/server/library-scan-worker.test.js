import { createOperationRunLeaseFixture } from '../../testing/operation-run-lease-fixtures.js';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  createLibraryScanWorker,
  shouldExtractLibraryFileTags,
} from '../../src/server/library/library-scan-worker.js';

const leaseForTest = (runId) => createOperationRunLeaseFixture({ runId, jobType: 'library_scan' });

test('scan requires its guarded catalogue owner and reports verified unique observations while keeping walk counts', async () => {
  assert.throws(() => createLibraryScanWorker({}), /guarded catalogue owner/u);
  let finish;
  const done = new Promise((resolve) => { finish = resolve; });
  let completed;
  let handoff;
  const lease = leaseForTest('run-deduplicated');
  const file = { canonicalPath: '/library/track.flac', relativePath: 'track.flac', filename: 'track.flac',
    extension: '.flac', sizeBytes: 12, fileState: 'observed' };
  const worker = createLibraryScanWorker({
    acquireLease: async () => lease,
    executeScan: async ({ onFile }) => {
      await onFile(file); await onFile(file);
      return { libraryRoot: '/library', filesSeen: 2 };
    },
    recordLibraryScanCatalogue: async (input) => {
      handoff = input;
      return { files: [{ ...file, id: 'persisted-file' }], observedFileCount: 1 };
    },
    markRunStarted: async () => true,
    markRunCompleted: async (input) => { completed = input; return true; },
    markRunFailed: async () => { assert.fail('A verified unique catalogue result should complete'); },
    releaseLease: async () => { finish(); },
  });
  await worker.startWorkerRun({ runId: 'run-deduplicated', libraryRoot: '/library' }); await done;
  assert.equal(handoff.expectedLease, lease); assert.equal(handoff.files.length, 2);
  assert.equal(handoff.requestedLibraryRoot, '/library');
  assert.equal(completed.summary.filesSeen, 2); assert.equal(completed.summary.observedFileCount, 1);
});

test('shouldExtractLibraryFileTags skips observed files with unchanged tag extraction stamps', () => {
  assert.equal(shouldExtractLibraryFileTags({
    fileState: 'observed',
    modifiedAt: '2026-04-30T18:00:00.000Z',
    sizeBytes: 123,
    tagExtractedModifiedAt: '2026-04-30T18:00:00.000Z',
    tagExtractedSizeBytes: 123,
    tagPayload: { title: 'Foil' },
  }), false);
  assert.equal(shouldExtractLibraryFileTags({
    fileState: 'observed',
    modifiedAt: '2026-04-30T18:01:00.000Z',
    sizeBytes: 123,
    tagExtractedModifiedAt: '2026-04-30T18:00:00.000Z',
    tagExtractedSizeBytes: 123,
    tagPayload: { title: 'Foil' },
  }), true);
  assert.equal(shouldExtractLibraryFileTags({
    fileState: 'observed',
    modifiedAt: '2026-04-30T18:00:00.000Z',
    sizeBytes: 124,
    tagExtractedModifiedAt: '2026-04-30T18:00:00.000Z',
    tagExtractedSizeBytes: 123,
    tagPayload: { title: 'Foil' },
  }), true);
  assert.equal(shouldExtractLibraryFileTags({
    fileState: 'observed',
    modifiedAt: '2026-04-30T18:00:00.000Z',
    sizeBytes: 123,
    tagExtractedModifiedAt: '2026-04-30T18:00:00.000Z',
    tagExtractedSizeBytes: 123,
    tagPayload: null,
  }), true);
  assert.equal(shouldExtractLibraryFileTags({
    fileState: 'ignored',
  }), false);
});

test('createLibraryScanWorker executes a scan and records completion summary', async (t) => {
  const rootDir = await mkdtemp(join(tmpdir(), 'harmoniarr-library-scan-'));
  const artistDir = join(rootDir, 'Artist');
  await mkdir(artistDir, { recursive: true });
  await writeFile(join(artistDir, 'track-01.flac'), 'audio-data');
  await writeFile(join(artistDir, 'cover.jpg'), 'image-data');

  const markRunStarted = t.mock.fn(async () => {});
  const markRunCompleted = t.mock.fn(async () => {});
  const markRunFailed = t.mock.fn(async () => {});
  const releaseLease = t.mock.fn(async () => {});
  const acquireLease = t.mock.fn(async ({ runId }) => leaseForTest(runId));
  const renewLease = t.mock.fn(async () => {});
  const startLeaseHeartbeat = t.mock.fn(() => {});
  const stopLeaseHeartbeat = t.mock.fn(() => {});
  const createOperationRunLeaseHeartbeatFn = t.mock.fn(() => ({
    start: startLeaseHeartbeat,
    stop: stopLeaseHeartbeat,
  }));
  const recordLibraryScanCatalogue = t.mock.fn(async () => ({
    files: [{
      canonicalPath: join(rootDir, 'Artist', 'cover.jpg'),
      fileState: 'ignored',
      id: 'file-image-1',
      relativePath: 'Artist/cover.jpg',
    }, {
      canonicalPath: join(rootDir, 'Artist', 'track-01.flac'),
      fileState: 'observed',
      id: 'file-1',
      modifiedAt: '2026-04-30T18:00:00.000Z',
      relativePath: 'Artist/track-01.flac',
      sizeBytes: 123,
      tagExtractedModifiedAt: null,
      tagExtractedSizeBytes: null,
      tagPayload: {
        title: 'Foil',
      },
    }],
    libraryRootId: 'root-1',
    observedFileCount: 2,
  }));
  const captureLibrarySidecarArtwork = t.mock.fn(async () => {});
  const extractLibraryFileTags = t.mock.fn(async () => {});
  const matchLibraryFiles = t.mock.fn(async () => {});
  const reconcileDiscoveryRequests = t.mock.fn(async () => {});
  const reconcileLibraryReleases = t.mock.fn(async () => {});
  const reconcileWantedReleases = t.mock.fn(async () => {});
  const worker = createLibraryScanWorker({
    acquireLease,
    captureLibrarySidecarArtwork,
    createOperationRunLeaseHeartbeatFn,
    extractLibraryFileTags,
    matchLibraryFiles,
    markRunCompleted,
    markRunFailed,
    markRunStarted,
    reconcileDiscoveryRequests,
    reconcileLibraryReleases,
    reconcileWantedReleases,
    recordLibraryScanCatalogue,
    releaseLease,
    renewLease,
  });

  const completion = new Promise((resolve) => {
    markRunCompleted.mock.mockImplementation(async (args) => {
      resolve(args);
    });
  });
  const leaseReleased = new Promise((resolve) => {
    releaseLease.mock.mockImplementation(async (args) => {
      resolve(args);
    });
  });

  await worker.startWorkerRun({
    libraryRoot: rootDir,
    releaseHints: [{
      canonicalPath: join(rootDir, 'Artist', 'track-01.flac'),
      metadataReleaseId: 'release-1',
    }],
    runId: 'run-1',
    triggeredByRunId: 'apply-run-1',
    triggerReason: 'import_candidate_apply',
  });

  const completionArgs = await completion;
  const releasedLeaseArgs = await leaseReleased;

  assert.equal(acquireLease.mock.callCount(), 1);
  assert.deepEqual(createOperationRunLeaseHeartbeatFn.mock.calls[0].arguments, [{
    expectedLease: leaseForTest('run-1'),
    renewLease,
    runId: 'run-1',
  }]);
  assert.equal(startLeaseHeartbeat.mock.callCount(), 1);
  assert.deepEqual(markRunStarted.mock.calls[0].arguments, [{
    expectedLease: leaseForTest('run-1'),
    runId: 'run-1',
    summary: {
      libraryRoot: rootDir,
      releaseHintCount: 1,
      triggeredByRunId: 'apply-run-1',
      triggerReason: 'import_candidate_apply',
    },
  }]);
  assert.equal(markRunFailed.mock.callCount(), 0);
  assert.equal(recordLibraryScanCatalogue.mock.callCount(), 1);
  assert.equal(recordLibraryScanCatalogue.mock.calls[0].arguments[0].libraryRootPath, rootDir);
  assert.equal(recordLibraryScanCatalogue.mock.calls[0].arguments[0].files.length, 2);
  assert.equal(recordLibraryScanCatalogue.mock.calls[0].arguments[0].runId, 'run-1');
  assert.deepEqual(recordLibraryScanCatalogue.mock.calls[0].arguments[0].expectedLease, leaseForTest('run-1'));
  assert.equal(recordLibraryScanCatalogue.mock.calls[0].arguments[0].requestedLibraryRoot, rootDir);
  assert.equal(extractLibraryFileTags.mock.callCount(), 1);
  assert.deepEqual(extractLibraryFileTags.mock.calls[0].arguments[0], {
    runId: 'run-1',
    expectedLease: leaseForTest('run-1'),
    requestedLibraryRoot: rootDir,
    libraryRootPath: rootDir,
    libraryRootId: 'root-1',
    files: [{
      canonicalPath: join(rootDir, 'Artist', 'track-01.flac'),
      fileState: 'observed',
      id: 'file-1',
      modifiedAt: '2026-04-30T18:00:00.000Z',
      relativePath: 'Artist/track-01.flac',
      scopeMetadataReleaseId: 'release-1',
      sizeBytes: 123,
      tagExtractedModifiedAt: null,
      tagExtractedSizeBytes: null,
      tagPayload: {
        title: 'Foil',
      },
    }],
  });
  assert.equal(captureLibrarySidecarArtwork.mock.callCount(), 1);
  assert.deepEqual(captureLibrarySidecarArtwork.mock.calls[0].arguments[0], {
    files: [{
      canonicalPath: join(rootDir, 'Artist', 'cover.jpg'),
      fileState: 'ignored',
      id: 'file-image-1',
      relativePath: 'Artist/cover.jpg',
    }, {
      canonicalPath: join(rootDir, 'Artist', 'track-01.flac'),
      fileState: 'observed',
      id: 'file-1',
      modifiedAt: '2026-04-30T18:00:00.000Z',
      relativePath: 'Artist/track-01.flac',
      scopeMetadataReleaseId: 'release-1',
      sizeBytes: 123,
      tagExtractedModifiedAt: null,
      tagExtractedSizeBytes: null,
      tagPayload: {
        title: 'Foil',
      },
    }],
  });
  assert.equal(matchLibraryFiles.mock.callCount(), 1);
  assert.deepEqual(matchLibraryFiles.mock.calls[0].arguments[0], {
    runId: 'run-1',
    expectedLease: leaseForTest('run-1'),
    requestedLibraryRoot: rootDir,
    libraryRootPath: rootDir,
    libraryRootId: 'root-1',
    files: [{
      canonicalPath: join(rootDir, 'Artist', 'track-01.flac'),
      fileState: 'observed',
      id: 'file-1',
      modifiedAt: '2026-04-30T18:00:00.000Z',
      relativePath: 'Artist/track-01.flac',
      scopeMetadataReleaseId: 'release-1',
      sizeBytes: 123,
      tagExtractedModifiedAt: null,
      tagExtractedSizeBytes: null,
      tagPayload: {
        title: 'Foil',
      },
    }],
  });
  assert.equal(reconcileLibraryReleases.mock.callCount(), 1);
  assert.deepEqual(reconcileLibraryReleases.mock.calls[0].arguments, [{
    runId: 'run-1',
    expectedLease: leaseForTest('run-1'),
    requestedLibraryRoot: rootDir,
    libraryRootPath: rootDir,
    libraryRootId: 'root-1',
  }]);
  assert.equal(reconcileWantedReleases.mock.callCount(), 1);
  assert.deepEqual(reconcileWantedReleases.mock.calls[0].arguments, [{
    workerContext: { operationType: 'library_scan', runId: 'run-1', expectedLease: leaseForTest('run-1') },
  }]);
  assert.equal(reconcileDiscoveryRequests.mock.callCount(), 1);
  assert.deepEqual(reconcileDiscoveryRequests.mock.calls[0].arguments, []);
  assert.deepEqual(
    recordLibraryScanCatalogue.mock.calls[0].arguments[0].files
      .map((file) => ({
        fileState: file.fileState,
        relativePath: file.relativePath,
      }))
      .sort((left, right) => left.relativePath.localeCompare(right.relativePath)),
    [
      {
        fileState: 'ignored',
        relativePath: 'Artist/cover.jpg',
      },
      {
        fileState: 'observed',
        relativePath: 'Artist/track-01.flac',
      },
    ],
  );
  assert.equal(completionArgs.runId, 'run-1');
  assert.equal(completionArgs.summary.filesSeen, 2);
  assert.equal(completionArgs.summary.filesMatched, 1);
  assert.equal(completionArgs.summary.filesUnmatched, 1);
  assert.equal(completionArgs.summary.libraryRoot, rootDir);
  assert.equal(completionArgs.summary.releaseHintCount, 1);
  assert.equal(completionArgs.summary.triggeredByRunId, 'apply-run-1');
  assert.equal(completionArgs.summary.triggerReason, 'import_candidate_apply');
  assert.equal(releaseLease.mock.callCount(), 1);
  assert.equal(stopLeaseHeartbeat.mock.callCount(), 1);
  assert.deepEqual(releasedLeaseArgs, {
    expectedLease: leaseForTest('run-1'),
    runId: 'run-1',
    status: 'completed',
  });
});

test('createLibraryScanWorker ignores sidecar artwork failures and still completes the scan', async (t) => {
  const executeScan = t.mock.fn(async () => ({
    filesMatched: 1,
    filesSeen: 2,
    filesUnmatched: 1,
    libraryRoot: '/library',
  }));
  const markRunStarted = t.mock.fn(async () => {});
  const markRunCompleted = t.mock.fn(async () => {});
  const markRunFailed = t.mock.fn(async () => {});
  const releaseLease = t.mock.fn(async () => {});
  const acquireLease = t.mock.fn(async ({ runId }) => leaseForTest(runId));
  const recordLibraryScanCatalogue = t.mock.fn(async () => ({
    files: [{
      canonicalPath: '/library/Artist/cover.jpg',
      fileState: 'ignored',
      id: 'file-image-1',
      relativePath: 'Artist/cover.jpg',
    }, {
      canonicalPath: '/library/Artist/track-01.flac',
      fileState: 'observed',
      id: 'file-1',
      relativePath: 'Artist/track-01.flac',
    }],
    libraryRootId: 'root-1',
    observedFileCount: 2,
  }));
  const captureLibrarySidecarArtwork = t.mock.fn(async () => {
    throw new Error('invalid sidecar');
  });

  const worker = createLibraryScanWorker({
    acquireLease,
    captureLibrarySidecarArtwork,
    executeScan,
    extractLibraryFileTags: t.mock.fn(async () => {}),
    markRunCompleted,
    markRunFailed,
    markRunStarted,
    matchLibraryFiles: t.mock.fn(async () => {}),
    recordLibraryScanCatalogue,
    releaseLease,
  });

  const completion = new Promise((resolve) => {
    markRunCompleted.mock.mockImplementation(async (args) => {
      resolve(args);
    });
  });

  await worker.startWorkerRun({
    libraryRoot: '/library',
    runId: 'run-2',
  });

  const completionArgs = await completion;

  assert.equal(captureLibrarySidecarArtwork.mock.callCount(), 1);
  assert.equal(markRunFailed.mock.callCount(), 0);
  assert.equal(completionArgs.runId, 'run-2');
});

test('createLibraryScanWorker requeues the run when a maintenance pause is requested', async (t) => {
  const acquireLease = t.mock.fn(async ({ runId }) => leaseForTest(runId));
  const createOperationRunLeaseHeartbeatFn = t.mock.fn(() => ({
    start: t.mock.fn(() => {}),
    stop: t.mock.fn(() => {}),
  }));
  const isCancellationRequested = t.mock.fn(async () => ({
    kind: 'paused',
    nextRetryAt: '2026-05-04T12:30:00.000Z',
    pauseCode: 'recovery_lock_conflict',
    pauseMessage: 'Library scan is paused while the restore maintenance lock is active.',
    pauseProvider: 'restore',
  }));
  const markRunCancelled = t.mock.fn(async () => {});
  const markRunCompleted = t.mock.fn(async () => {});
  const markRunFailed = t.mock.fn(async () => {});
  const markRunPaused = t.mock.fn(async () => {});
  const markRunStarted = t.mock.fn(async () => {});
  const releaseLease = t.mock.fn(async () => {});
  const renewLease = t.mock.fn(async () => {});
  const worker = createLibraryScanWorker({
    acquireLease,
    createOperationRunLeaseHeartbeatFn,
    recordLibraryScanCatalogue: async () => { assert.fail('Paused startup must not reach the catalogue owner'); },
    isCancellationRequested,
    markRunCancelled,
    markRunCompleted,
    markRunFailed,
    markRunPaused,
    markRunStarted,
    releaseLease,
    renewLease,
  });

  const paused = new Promise((resolve) => {
    markRunPaused.mock.mockImplementation(async (args) => {
      resolve(args);
    });
  });
  const leaseReleased = new Promise((resolve) => {
    releaseLease.mock.mockImplementation(async (args) => {
      resolve(args);
    });
  });

  await worker.startWorkerRun({
    libraryRoot: '/library',
    runId: 'run-paused',
  });

  const pausedArgs = await paused;
  const releasedLeaseArgs = await leaseReleased;

  assert.equal(markRunStarted.mock.callCount(), 0);
  assert.equal(markRunCompleted.mock.callCount(), 0);
  assert.equal(markRunFailed.mock.callCount(), 0);
  assert.equal(markRunCancelled.mock.callCount(), 0);
  assert.deepEqual(pausedArgs, {
    expectedLease: leaseForTest('run-paused'),
    nextAttemptAt: '2026-05-04T12:30:00.000Z',
    runId: 'run-paused',
    summary: {
      currentStep: 'Library scan paused by maintenance lock',
      libraryRoot: '/library',
      pauseCode: 'recovery_lock_conflict',
      pauseMessage: 'Library scan is paused while the restore maintenance lock is active.',
      pauseProvider: 'restore',
    },
  });
  assert.deepEqual(releasedLeaseArgs, {
    expectedLease: leaseForTest('run-paused'),
    runId: 'run-paused',
    status: 'paused',
  });
});

test('createLibraryScanWorker skips extraction and matching for unchanged files', async (t) => {
  const executeScan = t.mock.fn(async () => ({
    filesMatched: 1,
    filesSeen: 1,
    filesUnmatched: 0,
    libraryRoot: '/library',
  }));
  const extractLibraryFileTags = t.mock.fn(async () => {});
  const matchLibraryFiles = t.mock.fn(async () => {});
  const markRunCompleted = t.mock.fn(async () => {});
  const releaseLease = t.mock.fn(async () => {});
  const worker = createLibraryScanWorker({
    acquireLease: async ({ runId }) => leaseForTest(runId),
    executeScan,
    extractLibraryFileTags,
    markRunCompleted,
    markRunFailed: async () => {},
    markRunStarted: async () => {},
    matchLibraryFiles,
    recordLibraryScanCatalogue: async () => ({
      files: [{
        canonicalPath: '/library/Artist/track-01.flac',
        fileState: 'observed',
        id: 'file-1',
        modifiedAt: '2026-04-30T18:00:00.000Z',
        relativePath: 'Artist/track-01.flac',
        sizeBytes: 123,
        tagExtractedModifiedAt: '2026-04-30T18:00:00.000Z',
        tagExtractedSizeBytes: 123,
        tagPayload: { title: 'Foil' },
      }],
      libraryRootId: 'root-1',
      observedFileCount: 1,
    }),
    releaseLease,
  });

  const completion = new Promise((resolve) => {
    markRunCompleted.mock.mockImplementation(async (args) => {
      resolve(args);
    });
  });

  await worker.startWorkerRun({
    libraryRoot: '/library',
    runId: 'run-skip-tags',
  });

  await completion;

  assert.equal(extractLibraryFileTags.mock.callCount(), 0);
  assert.equal(matchLibraryFiles.mock.callCount(), 0);
});

test('createLibraryScanWorker matches freshly extracted tag payloads in the same scan', async (t) => {
  const extractLibraryFileTags = t.mock.fn(async ({ files }) => ({
    files: files.map((file) => ({
      ...file,
      tagPayload: { title: 'Freshly Extracted Title' },
    })),
  }));
  const matchLibraryFiles = t.mock.fn(async () => {});
  const markRunCompleted = t.mock.fn(async () => {});
  const worker = createLibraryScanWorker({
    acquireLease: async ({ runId }) => leaseForTest(runId),
    executeScan: async () => ({
      filesMatched: 1,
      filesSeen: 1,
      filesUnmatched: 0,
      libraryRoot: '/library',
    }),
    extractLibraryFileTags,
    markRunCompleted,
    markRunFailed: async () => {},
    markRunStarted: async () => {},
    matchLibraryFiles,
    recordLibraryScanCatalogue: async () => ({
      files: [{
        canonicalPath: '/library/Artist/track-01.flac',
        fileState: 'observed',
        id: 'file-1',
        modifiedAt: '2026-04-30T18:00:00.000Z',
        relativePath: 'Artist/track-01.flac',
        sizeBytes: 123,
        tagExtractedModifiedAt: null,
        tagExtractedSizeBytes: null,
        tagPayload: null,
      }],
      libraryRootId: 'root-1',
      observedFileCount: 1,
    }),
    releaseLease: async () => {},
  });

  const completion = new Promise((resolve) => {
    markRunCompleted.mock.mockImplementation(async (args) => {
      resolve(args);
    });
  });

  await worker.startWorkerRun({
    libraryRoot: '/library',
    runId: 'run-fresh-tags',
  });

  await completion;

  assert.equal(extractLibraryFileTags.mock.callCount(), 1);
  assert.deepEqual(matchLibraryFiles.mock.calls[0].arguments[0], {
    runId: 'run-fresh-tags',
    expectedLease: leaseForTest('run-fresh-tags'),
    requestedLibraryRoot: '/library',
    libraryRootPath: '/library',
    libraryRootId: 'root-1',
    files: [{
      canonicalPath: '/library/Artist/track-01.flac',
      fileState: 'observed',
      id: 'file-1',
      modifiedAt: '2026-04-30T18:00:00.000Z',
      relativePath: 'Artist/track-01.flac',
      sizeBytes: 123,
      tagExtractedModifiedAt: null,
      tagExtractedSizeBytes: null,
      tagPayload: { title: 'Freshly Extracted Title' },
    }],
  });
});

test('a scan also matches unchanged files whose import is not reflected yet', async () => {
  const unchanged = (id) => ({ id, canonicalPath: `/library/${id}.flac`, relativePath: `${id}.flac`, fileState: 'observed',
    modifiedAt: '2026-04-30T18:00:00.000Z', sizeBytes: 123, tagExtractedModifiedAt: '2026-04-30T18:00:00.000Z',
    tagExtractedSizeBytes: 123, tagPayload: { title: null } });
  const changed = { ...unchanged('changed'), tagPayload: null };
  const importedTracks = new Map([['imported', { metadataTrackId: 'track-1' }], ['changed', { metadataTrackId: 'track-2' }]]);
  let asked; let matched; let extracted;
  const worker = createLibraryScanWorker({
    acquireLease: async ({ runId }) => leaseForTest(runId),
    executeScan: async () => ({ filesSeen: 3, libraryRoot: '/library' }),
    extractLibraryFileTags: async ({ files }) => { extracted = files.map((file) => file.id); return { files }; },
    markRunCompleted: async () => true,
    markRunFailed: async ({ errorMessage }) => { assert.fail(errorMessage); },
    markRunStarted: async () => true,
    matchLibraryFiles: async (input) => { matched = input; },
    recordLibraryScanCatalogue: async () => ({ files: [unchanged('settled'), unchanged('imported'), changed],
      libraryRootId: 'root-1', observedFileCount: 3 }),
    releaseLease: async () => {},
    resolveImportedTracks: async (input) => { asked = input; return importedTracks; },
  });

  const { completion } = await worker.startWorkerRun({ libraryRoot: '/library', runId: 'run-imported' });
  await completion;

  assert.deepEqual(extracted, ['changed']);
  assert.deepEqual(asked, { changedFileIds: ['changed'], libraryRootId: 'root-1' });
  assert.deepEqual(matched.files.map((file) => file.id), ['changed', 'imported']);
  assert.equal(matched.importedTracks, importedTracks);
});

async function scanThatLooksForMissingCovers({ captureMissingAlbumCovers, isCancellationRequested }) {
  const ended = [];
  const worker = createLibraryScanWorker({
    acquireLease: async ({ runId }) => leaseForTest(runId),
    captureMissingAlbumCovers,
    executeScan: async () => ({ filesSeen: 0, libraryRoot: '/library' }),
    isCancellationRequested,
    markRunCancelled: async () => { ended.push('cancelled'); return true; },
    markRunCompleted: async () => { ended.push('completed'); return true; },
    markRunFailed: async ({ errorMessage }) => { assert.fail(errorMessage); },
    markRunStarted: async () => true,
    recordLibraryScanCatalogue: async () => ({ files: [], libraryRootId: 'root-1', observedFileCount: 0 }),
    releaseLease: async () => {},
  });
  const { completion } = await worker.startWorkerRun({ libraryRoot: '/library', runId: 'run-covers' });
  await completion;
  return ended;
}

test('a scan completes when looking for missing album covers fails', async () => {
  let askedFor;
  const ended = await scanThatLooksForMissingCovers({
    captureMissingAlbumCovers: async ({ libraryRootId }) => { askedFor = libraryRootId; throw new Error('database is busy'); },
  });

  assert.equal(askedFor, 'root-1');
  assert.deepEqual(ended, ['completed']);
});

test('a stop request ends the search for missing album covers and the scan', async () => {
  let stopRequested = false;
  let songsRead = 0;
  const ended = await scanThatLooksForMissingCovers({
    captureMissingAlbumCovers: async ({ beforeSong }) => {
      for (let song = 0; song < 3; song += 1) {
        await beforeSong();
        songsRead += 1;
        stopRequested = true;
      }
    },
    isCancellationRequested: async () => stopRequested,
  });

  assert.equal(songsRead, 1);
  assert.deepEqual(ended, ['cancelled']);
});
