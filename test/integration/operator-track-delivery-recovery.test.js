/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */
import assert from 'node:assert/strict';
import { after, before, suite, test } from 'node:test';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createPostgresIntegrationRuntime } from '../../testing/postgres-integration-runtime.js';
import { withIntegrationApp } from '../../testing/integration/app-runtime.js';
import { createOwnedMediaInspectionExecutor } from '../../testing/integration/owned-media-inspection-executor.js';
import { withWorkerTaskCleanup } from '../../src/server/worker-task-cleanup.js';
import { resolveIntegrationTestRuntimeConfig } from '../../testing/integration/runtime-config.js';
import { seedTrackDeliveryRecoveryFixture, runTrackDeliveryApply } from '../../testing/integration/operator-track-delivery-recovery-fixture.js';
import { createImportCandidateApplyOperationService } from '../../src/server/import-candidates/import-candidate-apply-operation-service.js';
import { createMediaFilesystemService } from '../../src/server/media/media-filesystem-service.js';
import { createLibraryWantedReleaseService } from '../../src/server/library/library-wanted-release-service.js';
import { createLibraryDiscoveryRequestService } from '../../src/server/library/library-discovery-request-service.js';
import { buildMediaRequestFulfillmentStatus } from '../../src/server/library/library-media-request-fulfillment-service.js';
import { createImportCandidateImportPendingSummaryService } from '../../src/server/import-candidates/import-candidate-import-pending-summary-service.js';
import { createImportCandidatePreviewService } from '../../src/server/import-candidates/import-candidate-preview-service.js';
import { createImportCandidateSelectionSummaryService } from '../../src/server/import-candidates/import-candidate-selection-summary-service.js';
import { seedImportCandidateFixture } from '../../testing/integration/import-candidate-fixtures.js';

const config = resolveIntegrationTestRuntimeConfig(); let postgres;
const refused = { code: 'operator_track_scope_verification_required' };

/** One open container checks every sound file of a scenario; starting one for each check took most of its time. */
function withDelivery(work) {
  let inspectionExecutor;
  return withIntegrationApp({ config,
    workspaceCleanupGuard: () => !inspectionExecutor || inspectionExecutor.canRemoveWorkspace(),
    withPostgresIntegrationRuntimeFn: ({ run, phaseObserver }) => postgres.runIsolatedDatabase(run, { phaseObserver }),
    run: ({ workspaceDir }) => withWorkerTaskCleanup(async () => {
      if (process.env.HARMONIARR_INTEGRATION_MEDIA_IMAGE) inspectionExecutor = createOwnedMediaInspectionExecutor({ workspaceDir, inspectionReadMode: 'api' });
      return work(await seedTrackDeliveryRecoveryFixture(workspaceDir, { inspectionExecutor }));
    }, () => inspectionExecutor?.close()) });
}

suite('Durable private delivery recovery and owned acquisition source lifecycle', () => {
  before(async () => { postgres = await createPostgresIntegrationRuntime({ config, env: {} }); }, { timeout: config.suiteSetupTimeoutMs });
  after(async () => { await postgres?.cleanup(); }, { timeout: config.suiteTeardownTimeoutMs });

  test('a failed second delivery reuses only recorded current bytes, publishes atomically and reopens only missing owned media', {
    timeout: config.scenarioTimeoutMs,
  }, () => withDelivery(async c => {
      const preview = await c.preview.previewImportCandidateApply({ importCandidateId: c.candidateId });
      const first = preview.files[0]; const second = preview.files[1];
      const filesystem = createMediaFilesystemService(); const mutations = [];
      const partial = createImportCandidateApplyOperationService({ mediaInspectionService: c.inspection,
        mediaFilesystemService: { ...filesystem, applyExclusiveFileMutationPlan: async plan => {
          mutations.push(plan);
          if (plan.destinationPath === second.libraryTarget.path) throw new Error('Controlled second private copy failure');
          return filesystem.applyExclusiveFileMutationPlan(plan);
        } } });
      const failed = await runTrackDeliveryApply(c, partial);
      assert.equal(failed.item.itemStatus, 'apply_failed');
      let current = await c.candidates.getImportCandidate({ importCandidateId: c.candidateId });
      assert.equal(current.status, 'import_pending');
      assert.equal(current.normalizedPayload.operatorTrackDeliveryProgress.files.length, 1);
      assert.equal(Object.hasOwn(current.normalizedPayload, 'operatorTrackFulfillment'), false);
      assert.equal((await c.pool.query('SELECT count(*)::integer AS count FROM operator_track_receipts WHERE import_candidate_id=$1', [c.candidateId])).rows[0].count, 0);
      const bytes = await readFile(first.libraryTarget.path);
      const progress = current.normalizedPayload.operatorTrackDeliveryProgress;
      await writeFile(first.libraryTarget.path, 'Changed first delivery');
      await assert.rejects(c.preview.previewImportCandidateApply({ importCandidateId: c.candidateId }), refused);
      await writeFile(first.libraryTarget.path, bytes);
      const owner = second.delivery.ownerId;
      const setMusicRoot = value => c.pool.query("UPDATE app_settings SET setting_value=$1::jsonb WHERE namespace='paths' AND setting_key='music'", [JSON.stringify(value)]);
      const originalRoot = (await c.pool.query("SELECT setting_value FROM app_settings WHERE namespace='paths' AND setting_key='music'")).rows[0].setting_value;
      const setProgress = value => c.pool.query("UPDATE import_candidates SET normalized_payload=jsonb_set(normalized_payload,'{operatorTrackDeliveryProgress}',$2::jsonb) WHERE id=$1", [c.candidateId, JSON.stringify(value)]);
      for (const change of ['root', 'disabled', 'consent', 'catalog', 'checkpoint']) {
        if (change === 'root') await setMusicRoot('/moved-library');
        if (change === 'disabled') await c.pool.query('UPDATE app_users SET is_disabled=TRUE WHERE id=$1', [owner]);
        if (change === 'consent') {
          await c.pool.query('UPDATE operator_track_override SET is_desired=FALSE WHERE app_user_id=$1', [owner]);
          assert.equal((await c.preview.previewImportCandidateApply({ importCandidateId: c.candidateId })).counts.readyCount, 2, 'The other person still wants their song');
          await c.pool.query('UPDATE operator_track_override SET is_desired=FALSE');
        }
        if (change === 'catalog') await c.pool.query("UPDATE metadata_tracks SET title='Changed catalog' WHERE id=$1", [progress.files[0].verifiedTrack.metadataTrackId]);
        if (change === 'checkpoint') await c.pool.query("UPDATE import_candidates SET normalized_payload=jsonb_set(normalized_payload,'{operatorTrackDeliveryProgress}','null'::jsonb) WHERE id=$1", [c.candidateId]);
        await assert.rejects(c.preview.previewImportCandidateApply({ importCandidateId: c.candidateId }), refused);
        if (change === 'root') await setMusicRoot(originalRoot);
        if (change === 'disabled') await c.pool.query('UPDATE app_users SET is_disabled=FALSE WHERE id=$1', [owner]);
        if (change === 'consent') await c.pool.query('UPDATE operator_track_override SET is_desired=TRUE');
        if (change === 'catalog') await c.pool.query('UPDATE metadata_tracks SET title=$2 WHERE id=$1', [progress.files[0].verifiedTrack.metadataTrackId, progress.files[0].verifiedTrack.title]);
        if (change === 'checkpoint') await setProgress(progress);
      }
      await c.pool.query(`CREATE FUNCTION reject_track_source_event() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF NEW.event_type='operator_track_source_retired' THEN RAISE EXCEPTION 'Controlled required source event'; END IF; RETURN NEW; END $$;
        CREATE TRIGGER reject_track_source_event BEFORE INSERT ON media_request_events FOR EACH ROW EXECUTE FUNCTION reject_track_source_event()`);
      const retryMutations = [];
      const recovery = createImportCandidateApplyOperationService({ mediaInspectionService: c.inspection,
        mediaFilesystemService: { ...filesystem, applyExclusiveFileMutationPlan: async plan => { retryMutations.push(plan); return filesystem.applyExclusiveFileMutationPlan(plan); } } });
      await runTrackDeliveryApply(c, recovery);
      current = await c.candidates.getImportCandidate({ importCandidateId: c.candidateId });
      assert.equal(current.status, 'import_pending'); assert.equal(current.normalizedPayload.operatorTrackDeliveryProgress.files.length, 2);
      assert.equal(Object.hasOwn(current.normalizedPayload, 'operatorTrackFulfillment'), false);
      assert.equal(retryMutations.length, 1); // The second staging copy already exists from the failed attempt.
      assert.equal((await c.pool.query('SELECT count(*)::integer AS count FROM operator_track_receipts WHERE import_candidate_id=$1', [c.candidateId])).rows[0].count, 0);
      assert.equal(retryMutations[0].destinationPath, second.libraryTarget.path);
      assert.deepEqual(await readFile(first.libraryTarget.path), bytes);
      assert.equal((await c.pool.query("SELECT COUNT(*)::int count FROM media_requests WHERE request_state='needs_fetch'")).rows[0].count, 2);
      await c.pool.query('DROP TRIGGER reject_track_source_event ON media_request_events');
      retryMutations.length = 0;
      const published = await runTrackDeliveryApply(c, recovery);
      assert.equal(published.item.itemStatus, 'applied'); assert.equal(retryMutations.length, 0);
      current = await c.candidates.getImportCandidate({ importCandidateId: c.candidateId });
      assert.equal(current.status, 'applied'); assert.equal(current.normalizedPayload.operatorTrackFulfillment.receipts.length, 2);
      const storedReceipts = (await c.pool.query('SELECT app_user_id,receipt FROM operator_track_receipts WHERE import_candidate_id=$1 ORDER BY app_user_id', [c.candidateId])).rows;
      assert.deepEqual(storedReceipts.map(row => row.receipt).sort((a, b) => a.ownerId.localeCompare(b.ownerId)),
        current.normalizedPayload.operatorTrackFulfillment.receipts.toSorted((a, b) => a.ownerId.localeCompare(b.ownerId)));
      assert.equal((await c.pool.query("SELECT COUNT(*)::int count FROM media_requests WHERE request_state='already_exists'")).rows[0].count, 2);
      assert.equal((await c.pool.query("SELECT COUNT(*)::int count FROM operation_runs WHERE operation_type='import_candidate_execution_planning'")).rows[0].count, 0);
      for (const file of preview.files) assert.equal((await stat(file.sourceFile.path)).isFile(), true);
      assert.equal((await stat(c.third)).isFile(), true);
      await assert.rejects(stat(join(first.delivery.libraryRoot, 'union', '03 Unrequested third.flac')), { code: 'ENOENT' });
      const wanted = createLibraryWantedReleaseService({ assertMaintenanceWriteAllowed: async () => {} });
      const discovery = createLibraryDiscoveryRequestService({ assertMaintenanceWriteAllowed: async () => {} });
      await wanted.reconcileWantedReleases(); await discovery.reconcileDiscoveryRequests();
      assert.equal((await c.pool.query('SELECT COUNT(*)::int count FROM library_wanted_releases')).rows[0].count, 0);
      assert.equal((await c.pool.query('SELECT COUNT(*)::int count FROM library_discovery_requests')).rows[0].count, 0);
      await writeFile(first.libraryTarget.path, 'Owned media is no longer the delivered bytes');
      await wanted.reconcileWantedReleases(); await discovery.reconcileDiscoveryRequests();
      assert.deepEqual((await c.pool.query('SELECT app_user_id FROM library_wanted_releases')).rows.map(row => row.app_user_id), [first.delivery.ownerId]);
      const requests = (await c.pool.query('SELECT * FROM media_requests')).rows;
      for (const request of requests) {
        const missing = request.requested_for_user_id === first.delivery.ownerId;
        assert.equal(request.request_state, missing ? 'needs_fetch' : 'already_exists');
        const status = buildMediaRequestFulfillmentStatus({ request: { id: request.id, evidence: request.evidence,
          requestedForUser: { id: request.requested_for_user_id } }, importCandidates: [current] });
        assert.equal(status.code === 'fulfilled', !missing);
      }
      await wanted.reconcileWantedReleases();
      assert.equal((await c.pool.query("SELECT COUNT(*)::int count FROM media_request_events WHERE event_type='operator_track_source_reopened'")).rows[0].count, 1);
      // A later scan recognises the changed file, for example after its tags were edited: it is still that song.
      const { scope } = current.normalizedPayload.operatorTrackFulfillment.receipts.find(receipt => receipt.ownerId === first.delivery.ownerId);
      const rootId = (await c.pool.query("INSERT INTO library_roots(name,path,canonical_path) VALUES('Music','/music','/music') RETURNING id")).rows[0].id;
      const fileId = (await c.pool.query(`INSERT INTO library_files(library_root_id,canonical_path,relative_path,filename,extension,size_bytes)
        VALUES($1,$2,'first.flac','first.flac','flac',1) RETURNING id`, [rootId, first.libraryTarget.path])).rows[0].id;
      await c.pool.query(`INSERT INTO library_file_matches(library_file_id,metadata_track_id,match_status,confidence,matched_by)
        VALUES($1,$2,'matched','high','test')`, [fileId, scope.tracks[0].metadataTrackId]);
      await wanted.reconcileWantedReleases(); await discovery.reconcileDiscoveryRequests();
      assert.equal((await c.pool.query('SELECT COUNT(*)::int count FROM library_wanted_releases')).rows[0].count, 0);
      assert.equal((await c.pool.query('SELECT COUNT(*)::int count FROM library_discovery_requests')).rows[0].count, 0);
      assert.equal((await c.pool.query("SELECT COUNT(*)::int count FROM media_requests WHERE request_state='already_exists'")).rows[0].count, 2);
    }));
  test('a delivery that was half done in personal folders before the upgrade finishes in the shared folder', {
    timeout: config.scenarioTimeoutMs,
  }, () => withDelivery(async c => {
      const [first, second] = (await c.preview.previewImportCandidateApply({ importCandidateId: c.candidateId })).files;
      const filesystem = createMediaFilesystemService();
      await runTrackDeliveryApply(c, createImportCandidateApplyOperationService({ mediaInspectionService: c.inspection,
        mediaFilesystemService: { ...filesystem, applyExclusiveFileMutationPlan: async plan => {
          if (plan.destinationPath === second.libraryTarget.path) throw new Error('Controlled second copy failure');
          return filesystem.applyExclusiveFileMutationPlan(plan);
        } } }));
      const { operatorTrackDeliveryProgress: progress } = (await c.candidates.getImportCandidate({ importCandidateId: c.candidateId })).normalizedPayload;
      const inPersonalFolder = file => {
        const libraryRoot = `${file.delivery.libraryRoot}/users/household/${file.delivery.ownerId}`;
        return { ...file, libraryPath: file.libraryPath.replace(file.delivery.libraryRoot, libraryRoot), delivery: { ...file.delivery, libraryRoot } };
      };
      const old = { ...progress, plans: progress.plans.map(inPersonalFolder), files: progress.files.map(inPersonalFolder) };
      assert.equal(old.files.length, 1);
      const oldPath = old.files[0].libraryPath;
      await mkdir(dirname(oldPath), { recursive: true }); await rename(first.libraryTarget.path, oldPath);
      const oldBytes = await readFile(oldPath);
      await c.pool.query("UPDATE import_candidates SET normalized_payload=jsonb_set(normalized_payload,'{operatorTrackDeliveryProgress}',$2::jsonb) WHERE id=$1", [c.candidateId, JSON.stringify(old)]);

      assert.equal((await c.preview.previewImportCandidateApply({ importCandidateId: c.candidateId })).counts.readyCount, 2);
      const { item } = await runTrackDeliveryApply(c, createImportCandidateApplyOperationService({ mediaInspectionService: c.inspection }));
      assert.equal(item.itemStatus, 'applied');
      const applied = await c.candidates.getImportCandidate({ importCandidateId: c.candidateId });
      assert.deepEqual(applied.normalizedPayload.operatorTrackFulfillment.receipts.map(receipt => receipt.ownerId).sort(), [first, second].map(file => file.delivery.ownerId).sort());
      for (const file of [first, second]) assert.equal((await stat(file.libraryTarget.path)).isFile(), true);
      assert.deepEqual(await readFile(oldPath), oldBytes, 'The copy in the old folder is left alone');
      assert.equal((await c.pool.query("SELECT COUNT(*)::int count FROM media_requests WHERE request_state='already_exists'")).rows[0].count, 2);
    }));
  test('a half-finished shared song is blocked in the lists without hiding another download', {
    timeout: config.scenarioTimeoutMs,
  }, () => withDelivery(async c => {
      const [first, second] = (await c.preview.previewImportCandidateApply({ importCandidateId: c.candidateId })).files;
      const filesystem = createMediaFilesystemService();
      await runTrackDeliveryApply(c, createImportCandidateApplyOperationService({ mediaInspectionService: c.inspection,
        mediaFilesystemService: { ...filesystem, applyExclusiveFileMutationPlan: async plan => {
          if (plan.destinationPath === second.libraryTarget.path) throw new Error('Controlled second copy failure');
          return filesystem.applyExclusiveFileMutationPlan(plan);
        } } }));
      const other = await seedImportCandidateFixture({ queryable: c.pool, candidateOverrides: { status: 'import_pending', folderPath: 'other' } });
      const setStatus = status => c.pool.query('UPDATE import_candidates SET status=$1 WHERE id=ANY($2::uuid[])', [status, [c.candidateId, other.id]]);
      const setDisabled = value => c.pool.query('UPDATE app_users SET is_disabled=$2 WHERE id=$1', [second.delivery.ownerId, value]);
      const { buildImportPendingCandidateSummary } = createImportCandidateImportPendingSummaryService({
        listImportCandidates: c.candidates.listImportCandidates, previewImportCandidateApply: c.preview.previewImportCandidateApply });
      const finished = async () => {
        const { importPendingCandidates } = await buildImportPendingCandidateSummary();
        assert.equal(importPendingCandidates.length, 2);
        assert.equal(importPendingCandidates.find(entry => entry.id === other.id).applyPreview.counts.totalFiles, 1);
        return importPendingCandidates.find(entry => entry.id === c.candidateId).importStatus;
      };
      const notAdded = /^This song download cannot be added yet\./u;
      assert.notEqual((await finished()).code, 'blocked');

      const moved = `${first.libraryTarget.path}.moved`;
      await rename(first.libraryTarget.path, moved);
      assert.match((await finished()).message, notAdded);
      await rename(moved, first.libraryTarget.path);
      await setDisabled(true);
      assert.match((await finished()).message, notAdded);

      await setStatus('selected');
      const { selectedCandidates, counts } = await createImportCandidateSelectionSummaryService({ listImportCandidates: c.candidates.listImportCandidates,
        previewImportCandidate: createImportCandidatePreviewService({ getImportCandidate: c.candidates.getImportCandidate }).previewImportCandidate,
      }).buildSelectedImportCandidateSummary();
      assert.equal(counts.totalSelected, 2);
      assert.match(selectedCandidates.find(entry => entry.id === c.candidateId).executionStatus.message, /^This song download cannot start yet\./u);
      assert.doesNotMatch(selectedCandidates.find(entry => entry.id === other.id).executionStatus.message, /song download/u);

      await setStatus('import_pending'); await setDisabled(false);
      assert.notEqual((await finished()).code, 'blocked');
    }));
  test('expiry during a required delivery event rolls back its checkpoint and leaves an unrecorded copy under review', {
    timeout: config.scenarioTimeoutMs,
  }, () => withDelivery(async c => {
      await c.pool.query(`CREATE FUNCTION expire_track_delivery_lease() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF NEW.event_type='operator_track_delivery_verified' THEN UPDATE job_leases
          SET expires_at=clock_timestamp()-INTERVAL '1 second' WHERE lease_key='import_candidate_apply:'||(NEW.details->>'operationRunId');
        END IF; RETURN NEW; END $$;
        CREATE TRIGGER expire_track_delivery_lease BEFORE INSERT ON import_candidate_events FOR EACH ROW EXECUTE FUNCTION expire_track_delivery_lease()`);
      const preview = await c.preview.previewImportCandidateApply({ importCandidateId: c.candidateId });
      const result = await runTrackDeliveryApply(c, createImportCandidateApplyOperationService({ mediaInspectionService: c.inspection }));
      assert.equal(result.item.itemStatus, 'apply_failed');
      const candidate = await c.candidates.getImportCandidate({ importCandidateId: c.candidateId });
      assert.equal(candidate.status, 'import_pending');
      assert.equal(Object.hasOwn(candidate.normalizedPayload, 'operatorTrackDeliveryProgress'), false);
      assert.equal(Object.hasOwn(candidate.normalizedPayload, 'operatorTrackFulfillment'), false);
      assert.equal((await c.pool.query("SELECT COUNT(*)::int count FROM import_candidate_events WHERE event_type='operator_track_delivery_verified'")).rows[0].count, 0);
      assert.equal((await stat(preview.files[0].libraryTarget.path)).isFile(), true);
      assert.equal((await c.preview.previewImportCandidateApply({ importCandidateId: c.candidateId })).summary.status, 'blocked');
      assert.equal((await c.pool.query("SELECT COUNT(*)::int count FROM media_requests WHERE request_state='already_exists'")).rows[0].count, 0);
      assert.equal((await c.pool.query("SELECT COUNT(*)::int count FROM operation_runs WHERE operation_type='import_candidate_execution_planning'")).rows[0].count, 0);
    }));
});
