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

import { createImportCandidateApplyPreviewService } from './import-candidate-apply-preview-service.js';
import { createImportCandidateApplyOperationService } from './import-candidate-apply-operation-service.js';
import { createImportCandidatePostApplyScanService } from './import-candidate-post-apply-scan-service.js';
import { createImportCandidateBulkReviewService } from './import-candidate-bulk-review-service.js';
import {
  listImportApplyRunItems,
  replaceImportApplyRunItems,
  updateImportApplyRunItem,
} from './import-candidate-apply-repository.js';
import { listImportOperations } from './import-candidate-operation-repository.js';
import { createImportCandidateApplyRunStore } from './import-candidate-apply-run-store.js';
import { createImportCandidateApplyService } from './import-candidate-apply-service.js';
import { createImportCandidateApplyQueueService } from './import-candidate-apply-queue-service.js';
import { createImportCandidateReleaseRecheckStore } from './import-candidate-release-recheck-store.js';
import { createImportCandidateQualityReviewSelectionService } from './import-candidate-quality-review-selection-service.js';
import { createImportCandidateQualityReviewScopeService } from './import-candidate-quality-review-scope-service.js';
import { createImportCandidateReleaseRecheckGuardService } from './import-candidate-release-recheck-guard-service.js';
import { createImportCandidateApplySummaryService } from './import-candidate-apply-summary-service.js';
import { createImportCandidateApplyWorker } from './import-candidate-apply-worker.js';
import { createImportCandidateReleaseHintService } from './import-candidate-release-hint-service.js';
import { createImportCandidateMediaInspectionRunStore } from './import-candidate-media-inspection-run-store.js';
import { createImportCandidateMediaInspectionService } from './import-candidate-media-inspection-service.js';
import { createImportCandidateMediaInspectionSummaryService } from './import-candidate-media-inspection-summary-service.js';
import { createImportCandidateMediaInspectionWorker } from './import-candidate-media-inspection-worker.js';
import { createImportCandidateTranscodeRunStore } from './import-candidate-transcode-run-store.js';
import { createImportCandidateTranscodeService } from './import-candidate-transcode-service.js';
import { createImportCandidateTranscodeWorker } from './import-candidate-transcode-worker.js';
import { createImportCandidateFileDecisionService } from './import-candidate-file-decision-service.js';
import { createImportCandidateExecutionRunStore } from './import-candidate-execution-run-store.js';
import { resolveImportCandidateExecutionHeartbeatConfig } from './import-candidate-execution-heartbeat-config.js';
import { createImportCandidateExecutionHeartbeatState } from './import-candidate-execution-heartbeat-state.js';
import { createImportCandidateExecutionReconciliationService } from './import-candidate-execution-reconciliation-service.js';
import { createMusicQueueRecoveryService } from './music-queue-recovery-service.js';
import { createMusicQueueRecoveryExecutionPolicyService } from './music-queue-recovery-execution-policy-service.js';
import { createMusicQueueRecoveryLifecycleService } from './music-queue-recovery-lifecycle-service.js';
import { createMusicQueueExecutionObservationService } from './music-queue-execution-observation-service.js';
import { createImportExecutionHandoffService } from './import-execution-handoff-service.js';
import { createImportCandidateDownloadAdoptionService } from './import-candidate-download-adoption-service.js';
import { createImportCandidateDownloadOriginService } from './import-candidate-download-origin-service.js';
import { createImportExecutionPreProviderService } from './import-execution-pre-provider-service.js';
import { createImportExecutionPreparationClosureService } from './import-execution-preparation-closure-service.js';
import { createImportCandidateRecoveryService } from './import-candidate-recovery-service.js';
import { createImportCandidateExecutionService } from './import-candidate-execution-service.js';
import { createImportCandidateExecutionSummaryService } from './import-candidate-execution-summary-service.js';
import { createImportCandidateExecutionWorker } from './import-candidate-execution-worker.js';
import { createImportExecutionTransferLinkStore } from './import-execution-transfer-link-store.js';
import { createImportCandidateAutoApplyRunService } from './import-candidate-auto-apply-run-service.js';
import { createImportCandidateMusicQueueAutoSafeAddService } from './import-candidate-music-queue-auto-safe-add-service.js';
import { createImportCandidatePreflightReviewService } from './import-candidate-preflight-review-service.js';
import { createImportCandidateAutoDownloadRunService } from './import-candidate-auto-download-run-service.js';
import { createImportCandidateAutoSelectionService } from './import-candidate-auto-selection-service.js';
import { createImportCandidateSafeAutoAddQualityGateService } from './import-candidate-safe-auto-add-quality-gate.js';
import { createImportCandidateImportPendingSummaryService } from './import-candidate-import-pending-summary-service.js';
import { createImportCandidateReleaseAddDiagnosticsService } from './import-candidate-release-add-diagnostics-service.js';
import { createImportCandidateReleaseManualSafeAddService } from './import-candidate-release-manual-safe-add-service.js';
import { createImportCandidateReleaseSafeAddRecheckService } from './import-candidate-release-safe-add-recheck-service.js';
import { listImportCandidateFileDecisions } from './import-candidate-file-decision-repository.js';
import {
  findUnconfirmedImportExecutionHandoff,
  listImportExecutionRunItems,
  initializeImportExecutionRunItems,
  recordImportExecutionAcceptedObservation,
  updateImportExecutionRunItem,
  upsertImportExecutionRunItem,
} from './import-candidate-execution-repository.js';
import { createImportCandidateReputationEnrichmentService } from './import-candidate-reputation-enrichment-service.js';
import { createImportCandidateService, normalizeSlskdResponsesToImportCandidates } from './import-candidate-service.js';
import { createImportCandidatePreviewService } from './import-candidate-preview-service.js';
import { createImportCandidateSelectionSummaryService } from './import-candidate-selection-summary-service.js';
import { createCandidateBrowseEnrichmentService } from '../library/candidate-browse-enrichment-service.js';
import { createSlskdBrowseCacheStore } from '../slskd/slskd-browse-cache-store.js';
import { createMediaInspectionService } from '../media/media-inspection-service.js';
import { createMediaFileMutationConfirmationService } from '../media/media-file-mutation-confirmation-service.js';
import { createMediaLosslessRetentionPolicyService } from '../media/media-lossless-retention-policy-service.js';
import { createMediaTranscodeExecutionService } from '../media/media-transcode-execution-service.js';
import { createMediaTranscodePlanningService } from '../media/media-transcode-planning-service.js';
import { createFfmpegSpectralAnalyzer } from '../media/ffmpeg-spectral-analyzer.js';
import { createFileContentHasher } from '../media/file-content-hasher.js';
import { createMediaSpectralProofService } from '../media/media-spectral-proof-service.js';
import { createSourceUserSpectralCacheStore } from '../activity/source-user-spectral-cache-store.js';
import { createSourceUserSpectralJobStore } from '../activity/source-user-spectral-job-store.js';
import { createSourceUserSpectralSidecarService } from '../activity/source-user-spectral-sidecar-service.js';
import { createOperationRunInterruptionGate } from '../operation-run-cancellation.js';
import { createMaintenanceLockService } from '../recovery/maintenance-lock-service.js';
import { createMaintenanceLockWriteGuardService } from '../recovery/maintenance-lock-write-guard-service.js';
import { createSlskdTransferSnapshotService } from '../slskd/slskd-transfer-snapshot-service.js';
import { createSlskdDownloadHandoffReconciliationService } from '../slskd/slskd-download-handoff-reconciliation-service.js';
import { loadSettings } from '../settings.js';
import { createAcquisitionQualityPolicyService } from '../acquisition/acquisition-quality-policy-service.js';

export function createImportCandidateModule({
  getMediaToolingStatus = async () => ({
    details: {
      ffmpegAvailable: true,
      ffprobeAvailable: true,
    },
    status: 'healthy',
  }),
  getAppUserById = null,
  listIgnoredUsernamesFn = async () => [],
  listSourceUserReputationIndexFn = async () => new Map(),
  onDownloadCompletedFn = null,
  onReleaseAddedFn = null,
  recordActivityEventFn = null,
  recordSourceUserOutcomeEvidenceFn,
  recordSpectralOutcomeEvidenceFn = null,
  scheduleLibraryScan = null,
  queueDeferredLibraryScan = null,
  scheduleDownloadRecoveryRediscovery = null,
  postApplyScanService = createImportCandidatePostApplyScanService({
    queueDeferredLibraryScan,
    startLibraryScan: scheduleLibraryScan,
  }),
  sendFulfillmentNotificationFn = null,
  slskdService,
  mediaInspectionService = createMediaInspectionService({
    getMediaToolingStatus,
  }),
  mediaTranscodeExecutionService = createMediaTranscodeExecutionService({
    getMediaToolingStatus,
  }),
  mediaLosslessRetentionPolicyService = createMediaLosslessRetentionPolicyService(),
  mediaFileMutationConfirmationService = createMediaFileMutationConfirmationService(),
  mediaTranscodePlanningService = createMediaTranscodePlanningService(),
  analyzeSpectralCutoffFn = createFfmpegSpectralAnalyzer().analyzeSpectralCutoff,
  spectralCacheStore = createSourceUserSpectralCacheStore(),
  fileContentHasher = createFileContentHasher(),
  sourceUserSpectralSidecarService = createSourceUserSpectralSidecarService({
    spectralJobStore: createSourceUserSpectralJobStore(),
    analyzeSpectralCutoffFn,
    recordSpectralOutcomeEvidenceFn,
    hashFileFn: fileContentHasher.hashFile,
    spectralCacheStore,
  }),
  importCandidateReputationEnrichmentService = createImportCandidateReputationEnrichmentService({
    listSourceUserReputationIndexFn,
  }),
  browseEnrichmentService = typeof slskdService?.browseUserDirectory === 'function'
    ? createCandidateBrowseEnrichmentService({
      browseUserDirectoryFn: slskdService.browseUserDirectory,
      normalizeSlskdResponsesFn: normalizeSlskdResponsesToImportCandidates,
      browseCacheStore: createSlskdBrowseCacheStore(),
    })
    : null,
  importCandidateService = createImportCandidateService({
    listIgnoredUsernamesFn,
    listSourceUserReputationIndexFn,
    loadSettingsFn: loadSettings,
    recordSourceUserOutcomeEvidenceFn,
    slskdService,
    browseEnrichmentService,
  }),
  importCandidatePreviewService = createImportCandidatePreviewService({
    getImportCandidate: importCandidateService.getImportCandidate,
    getAppUserById,
  }),
  importCandidateApplyPreviewService = createImportCandidateApplyPreviewService({
    listImportCandidateFileDecisions,
    mediaInspectionService,
    mediaLosslessRetentionPolicyService,
    mediaTranscodePlanningService,
    previewImportCandidate: importCandidatePreviewService.previewImportCandidate,
  }),
  importCandidateApplyOperationService = createImportCandidateApplyOperationService({
    mediaInspectionService,
    mediaTranscodeExecutionService,
  }),
  importCandidateReleaseHintService = createImportCandidateReleaseHintService(),
  importCandidateSelectionSummaryService = createImportCandidateSelectionSummaryService({
    listImportCandidates: importCandidateService.listImportCandidates,
    previewImportCandidate: importCandidatePreviewService.previewImportCandidate,
  }),
  importCandidateImportPendingSummaryService = createImportCandidateImportPendingSummaryService({
    listImportCandidates: importCandidateService.listImportCandidates,
    previewImportCandidateApply: importCandidateApplyPreviewService.previewImportCandidateApply,
  }),
  importCandidateReleaseAddDiagnosticsService = createImportCandidateReleaseAddDiagnosticsService(),
  importCandidateReleaseManualSafeAddService = null,
  importCandidateReleaseSafeAddRecheckService = null,
  importCandidateExecutionHeartbeatConfig = resolveImportCandidateExecutionHeartbeatConfig(),
  importCandidateExecutionHeartbeatState = createImportCandidateExecutionHeartbeatState(),
  maintenanceLockService = createMaintenanceLockService(),
  maintenanceLockOperationPauseService = null,
  maintenanceLockWriteGuardService = createMaintenanceLockWriteGuardService({
    listActiveMaintenanceLocks: maintenanceLockService.listActiveMaintenanceLocks,
  }),
  slskdTransferSnapshotService = createSlskdTransferSnapshotService({
    getDownloads: slskdService.getDownloads,
    getBoundDownloads: typeof slskdService.getBoundDownloads === 'function' ? slskdService.getBoundDownloads : undefined,
  }),
  slskdDownloadHandoffReconciliationService = createSlskdDownloadHandoffReconciliationService({ getDownloadBatchEvidence: (...args) => slskdService.getDownloadBatchEvidence(...args) }),
  importCandidateMediaInspectionRunStore = createImportCandidateMediaInspectionRunStore(),
  importCandidateTranscodeRunStore = createImportCandidateTranscodeRunStore(),
  importCandidateExecutionRunStore = createImportCandidateExecutionRunStore(),
  importExecutionTransferLinkStore = createImportExecutionTransferLinkStore(),
  importExecutionPreProviderService = createImportExecutionPreProviderService(),
  importExecutionPreparationClosureService = createImportExecutionPreparationClosureService(),
  importExecutionHandoffService = createImportExecutionHandoffService({ transferLinkStore: importExecutionTransferLinkStore,
    preProviderService: importExecutionPreProviderService }),
  importCandidateDownloadAdoptionService = createImportCandidateDownloadAdoptionService({
    adoptDownloadHandoff: importExecutionHandoffService.adoptDownloadHandoff,
    listAdoptionTransfers: (...args) => slskdService.listAdoptionTransfers(...args),
    validateSelectedAdoptionTransfers: (...args) => slskdService.validateSelectedAdoptionTransfers(...args),
    assertMaintenanceWriteAllowed: ({ queryable } = {}) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({ operationLabel: 'Existing download adoption', queryable }),
  }),
  importCandidateDownloadOriginService = createImportCandidateDownloadOriginService({
    prepareDownloadDispatch: (...args) => slskdService.prepareDownloadDispatch(...args),
    getDownloadBatchEvidence: (...args) => slskdService.getDownloadBatchEvidence(...args),
    confirmDownloadHandoff: importExecutionHandoffService.confirmDownloadHandoff,
    assertMaintenanceWriteAllowed: ({ queryable } = {}) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'Download origin resolution', queryable }),
  }),
  importCandidateApplyRunStore = createImportCandidateApplyRunStore(),
  importCandidateReleaseRecheckStore = createImportCandidateReleaseRecheckStore(),
  importCandidateSafeAutoAddQualityGateService = createImportCandidateSafeAutoAddQualityGateService({
    preAddSpectralProofService: createMediaSpectralProofService({
      analyzeSpectralCutoffFn,
      hashFileFn: fileContentHasher.hashFile,
      spectralCacheStore,
    }),
    qualityPolicyService: createAcquisitionQualityPolicyService(),
  }),
  musicQueueRecoveryService = createMusicQueueRecoveryService({
    assertMaintenanceWriteAllowed: ({ queryable } = {}) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({ operationLabel: 'Music Queue recovery', queryable }),
    createExecutionRun: importCandidateExecutionRunStore.createOperationRun,
    recordSourceOutcome: recordSourceUserOutcomeEvidenceFn,
  }),
  musicQueueRecoveryExecutionPolicyService = createMusicQueueRecoveryExecutionPolicyService({
    store: musicQueueRecoveryService.store,
    assertMaintenanceWriteAllowed: () => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({ operationLabel: 'Music Queue recovery download' }),
  }),
  musicQueueRecoveryLifecycleService = createMusicQueueRecoveryLifecycleService({ store: musicQueueRecoveryService.store }),
  musicQueueExecutionObservationService = createMusicQueueExecutionObservationService({ store: musicQueueRecoveryService.store }),
  importCandidateRecoveryService = createImportCandidateRecoveryService({
    musicQueueRecoveryService,
    createRecoveryExecutionRun: importCandidateExecutionRunStore.createOperationRun,
    getImportCandidate: importCandidateService.getImportCandidate,
    markImportCandidateDownloadFailed: importCandidateService.markImportCandidateDownloadFailed,
    markImportCandidateImportBlocked: importCandidateService.markImportCandidateImportBlocked,
    markImportCandidateQualityFailed: importCandidateService.markImportCandidateQualityFailed,
    qualityPolicyService: createAcquisitionQualityPolicyService(),
    retryImportCandidateDownload: importCandidateService.retryImportCandidateDownload,
    scheduleDownloadRecoveryRediscovery,
  }),
  importCandidateFileDecisionService = createImportCandidateFileDecisionService({
    previewImportCandidateApply: importCandidateApplyPreviewService.previewImportCandidateApply,
  }),
  importCandidateExecutionWorker = createImportCandidateExecutionWorker({
    acquireLease: importCandidateExecutionRunStore.acquireLease,
    buildSelectedImportCandidateSummary: importCandidateSelectionSummaryService.buildSelectedImportCandidateSummary,
    enqueueDownloads: slskdService.enqueueDownloads,
    prepareDownloadDispatch: (...args) => slskdService.prepareDownloadDispatch(...args),
    findMatchingTransfers: slskdDownloadHandoffReconciliationService.findMatchingTransfers,
    getImportCandidate: importCandidateService.getImportCandidate,
    prepareDownloadHandoff: importExecutionHandoffService.prepareDownloadHandoff,
    beginPreparation: importExecutionPreProviderService.beginPreparation,
    refusePreparation: importExecutionPreProviderService.refusePreparation,
    markDispatchPossible: importExecutionPreProviderService.markDispatchPossible,
    confirmDownloadHandoff: importExecutionHandoffService.confirmDownloadHandoff,
    assertDownloadHandoffCurrent: importExecutionHandoffService.assertDownloadHandoffCurrent,
    recordDownloadHandoffNotDispatched: importExecutionHandoffService.recordDownloadHandoffNotDispatched,
    getLease: importCandidateExecutionRunStore.getLease,
    ownsRecoveryCandidate: importCandidateRecoveryService.ownsRecoveryCandidate,
    reopenImportCandidate: importCandidateService.reopenImportCandidate,
    resolveRecoveryExecution: musicQueueRecoveryExecutionPolicyService.resolveRecoveryExecution,
    assertRecoveryExecutionCurrent: musicQueueRecoveryExecutionPolicyService.assertRecoveryExecutionCurrent,
    retireRecoveryExecution: musicQueueRecoveryLifecycleService.retireExecution,
    handleImportCandidateDownloadFailure: importCandidateRecoveryService.handleImportCandidateDownloadFailure,
    isCancellationRequested: maintenanceLockOperationPauseService
      ? createOperationRunInterruptionGate({
        isCancellationRequested: importCandidateExecutionRunStore.isCancellationRequested,
        operationLabel: 'Import execution',
        operationPauseService: maintenanceLockOperationPauseService,
      })
      : importCandidateExecutionRunStore.isCancellationRequested,
    markImportCandidateDownloadFailed: importCandidateService.markImportCandidateDownloadFailed,
    markRunCancelled: importCandidateExecutionRunStore.markRunCancelled,
    markRunCompleted: importCandidateExecutionRunStore.markRunCompleted,
    markRunFailed: importCandidateExecutionRunStore.markRunFailed,
    markRunPaused: importCandidateExecutionRunStore.markRunPaused,
    markRunStarted: importCandidateExecutionRunStore.markRunStarted,
    recordActivityEventFn,
    releaseLease: importCandidateExecutionRunStore.releaseLease,
    listImportExecutionRunItems,
    renewLease: importCandidateExecutionRunStore.renewLease,
    initializeImportExecutionRunItems,
    updateImportExecutionRunItem,
    upsertImportExecutionRunItem,
  }),
  importCandidateApplyWorker = createImportCandidateApplyWorker({
    acquireLease: importCandidateApplyRunStore.acquireLease,
    applyImportCandidatePreview: importCandidateApplyOperationService.applyImportCandidatePreview,
    buildImportPendingCandidateSummary: importCandidateImportPendingSummaryService.buildImportPendingCandidateSummary,
    buildPostApplyReleaseHints: importCandidateReleaseHintService.buildPostApplyReleaseHints,
    confirmPendingMutation: mediaFileMutationConfirmationService.confirmMutation,
    isCancellationRequested: maintenanceLockOperationPauseService
      ? createOperationRunInterruptionGate({
        isCancellationRequested: importCandidateApplyRunStore.isCancellationRequested,
        operationLabel: 'Import apply',
        operationPauseService: maintenanceLockOperationPauseService,
      })
      : importCandidateApplyRunStore.isCancellationRequested,
    markImportCandidateApplied: importCandidateService.markImportCandidateApplied,
    markRunCancelled: importCandidateApplyRunStore.markRunCancelled,
    markRunCompleted: importCandidateApplyRunStore.markRunCompleted,
    markRunFailed: importCandidateApplyRunStore.markRunFailed,
    markRunPaused: importCandidateApplyRunStore.markRunPaused,
    markRunStarted: importCandidateApplyRunStore.markRunStarted,
    handleImportCandidateQualityFailure: importCandidateRecoveryService.handleImportCandidateQualityFailure,
    listImportApplyRunItems,
    listImportOperations,
    previewImportCandidateApply: importCandidateApplyPreviewService.previewImportCandidateApply,
    safeAutoAddQualityGateService: importCandidateSafeAutoAddQualityGateService,
    resolveCurrentSafeAutoAddCandidate: (input) => importCandidateReleaseSafeAddRecheck.resolveCurrentQueuedRecheckCandidate(input),
    assertCurrentSafeAutoAddCandidate: (input) => importCandidateReleaseSafeAddRecheck.assertQueuedRecheckCandidateCurrent(input),
    releaseLease: importCandidateApplyRunStore.releaseLease,
    renewLease: importCandidateApplyRunStore.renewLease,
    replaceImportApplyRunItems,
    scheduleLibraryScan: postApplyScanService.schedulePostApplyLibraryScan,
    sendFulfillmentNotificationFn,
    onReleaseAddedFn,
    recordActivityEventFn,
    enqueueSpectralAnalysisFn: sourceUserSpectralSidecarService.enqueueForAppliedCandidate,
    processPendingSpectralJobsFn: sourceUserSpectralSidecarService.processPendingSpectralJobs,
    updateImportApplyRunItem,
  }),
  importCandidateMediaInspectionWorker = createImportCandidateMediaInspectionWorker({
    acquireLease: importCandidateMediaInspectionRunStore.acquireLease,
    buildSelectedImportCandidateSummary: importCandidateSelectionSummaryService.buildSelectedImportCandidateSummary,
    isCancellationRequested: maintenanceLockOperationPauseService
      ? createOperationRunInterruptionGate({
        isCancellationRequested: importCandidateMediaInspectionRunStore.isCancellationRequested,
        operationLabel: 'Media inspection',
        operationPauseService: maintenanceLockOperationPauseService,
      })
      : importCandidateMediaInspectionRunStore.isCancellationRequested,
    markRunCancelled: importCandidateMediaInspectionRunStore.markRunCancelled,
    markRunCompleted: importCandidateMediaInspectionRunStore.markRunCompleted,
    markRunFailed: importCandidateMediaInspectionRunStore.markRunFailed,
    markRunPaused: importCandidateMediaInspectionRunStore.markRunPaused,
    markRunStarted: importCandidateMediaInspectionRunStore.markRunStarted,
    previewImportCandidateApply: importCandidateApplyPreviewService.previewImportCandidateApply,
    recordActivityEventFn,
    releaseLease: importCandidateMediaInspectionRunStore.releaseLease,
    renewLease: importCandidateMediaInspectionRunStore.renewLease,
  }),
  importCandidateTranscodeWorker = createImportCandidateTranscodeWorker({
    acquireLease: importCandidateTranscodeRunStore.acquireLease,
    buildSelectedImportCandidateSummary: importCandidateSelectionSummaryService.buildSelectedImportCandidateSummary,
    executeTranscodeCandidate: mediaTranscodeExecutionService.executeCandidate,
    isCancellationRequested: maintenanceLockOperationPauseService
      ? createOperationRunInterruptionGate({
        isCancellationRequested: importCandidateTranscodeRunStore.isCancellationRequested,
        operationLabel: 'Transcode orchestration',
        operationPauseService: maintenanceLockOperationPauseService,
      })
      : importCandidateTranscodeRunStore.isCancellationRequested,
    markRunCancelled: importCandidateTranscodeRunStore.markRunCancelled,
    markRunCompleted: importCandidateTranscodeRunStore.markRunCompleted,
    markRunFailed: importCandidateTranscodeRunStore.markRunFailed,
    markRunPaused: importCandidateTranscodeRunStore.markRunPaused,
    markRunStarted: importCandidateTranscodeRunStore.markRunStarted,
    previewImportCandidateApply: importCandidateApplyPreviewService.previewImportCandidateApply,
    releaseLease: importCandidateTranscodeRunStore.releaseLease,
    renewLease: importCandidateTranscodeRunStore.renewLease,
  }),
  importCandidateExecutionService = createImportCandidateExecutionService({
    assertMaintenanceWriteAllowed: () => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'import candidate execution planning',
    }),
    createOperationRun: importCandidateExecutionRunStore.createOperationRun,
    findUnconfirmedImportExecutionHandoff,
    getActiveRun: importCandidateExecutionRunStore.getActiveRun,
    listImportCandidates: importCandidateService.listImportCandidates,
  }),
  importCandidateApplyQueueService = createImportCandidateApplyQueueService({
    assertMaintenanceWriteAllowed: ({ queryable } = {}) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'import candidate apply',
      queryable,
    }),
    createOperationRun: importCandidateApplyRunStore.createOperationRun,
    getActiveRun: importCandidateApplyRunStore.getActiveRun,
  }),
  importCandidateApplyService = createImportCandidateApplyService({
    assertMaintenanceWriteAllowed: ({ queryable } = {}) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'import candidate apply', queryable,
    }),
    buildImportPendingCandidateSummary: importCandidateImportPendingSummaryService.buildImportPendingCandidateSummary,
    createOperationRun: importCandidateApplyRunStore.createOperationRun,
    getActiveRun: importCandidateApplyRunStore.getActiveRun,
    applyQueueService: importCandidateApplyQueueService,
  }),
  importCandidateReleaseRecheckGuardService = createImportCandidateReleaseRecheckGuardService({
    assertMaintenanceWriteAllowed: ({ queryable }) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'library-add prerequisite recheck', queryable,
    }),
    recheckStore: importCandidateReleaseRecheckStore,
    getImportCandidate: importCandidateService.getImportCandidate,
    listFileDecisions: listImportCandidateFileDecisions,
    resumeImportCandidateForSafeAdd: importCandidateService.resumeImportCandidateForSafeAdd,
    recordPreparedLibraryAddReview: createImportCandidatePreflightReviewService({
      markImportCandidateImportBlocked: importCandidateService.markImportCandidateImportBlocked }).recordPreparedLibraryAddReview,
    queuePreparedImportCandidateApply: importCandidateApplyQueueService.queuePreparedImportCandidateApply,
  }),
  importCandidateQualityReviewScopeService = createImportCandidateQualityReviewScopeService({
    recheckStore: importCandidateReleaseRecheckStore,
    getImportCandidate: importCandidateService.getImportCandidate,
    assertMaintenanceWriteAllowed: ({ queryable }) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'quality-review action', queryable,
    }),
  }),
  importCandidateQualityReviewSelectionService = createImportCandidateQualityReviewSelectionService({
    scopeService: importCandidateQualityReviewScopeService, selectImportCandidate: importCandidateService.selectImportCandidate,
  }),
  importCandidateReleaseSafeAddRecheck = importCandidateReleaseSafeAddRecheckService
    ?? createImportCandidateReleaseSafeAddRecheckService({
      recheckStore: importCandidateReleaseRecheckStore,
      getImportCandidate: importCandidateService.getImportCandidate,
      getMediaToolingStatus,
      previewImportCandidateApply: importCandidateApplyPreviewService.previewImportCandidateApply,
      listFileDecisions: listImportCandidateFileDecisions,
      commitPreparedReleaseRecheck: importCandidateReleaseRecheckGuardService.commitPreparedReleaseRecheck,
      safeAutoAddQualityGateService: importCandidateSafeAutoAddQualityGateService,
    }),
  importCandidateReleaseManualSafeAdd = importCandidateReleaseManualSafeAddService
    ?? createImportCandidateReleaseManualSafeAddService({
      recheckStore: importCandidateReleaseRecheckStore,
      getImportCandidate: importCandidateService.getImportCandidate,
      listFileDecisions: listImportCandidateFileDecisions,
      previewImportCandidateApply: importCandidateApplyPreviewService.previewImportCandidateApply,
      safeAutoAddQualityGateService: importCandidateSafeAutoAddQualityGateService,
      commitPreparedReleaseLibraryAdd: importCandidateReleaseRecheckGuardService.commitPreparedReleaseLibraryAdd,
    }),
  importCandidateMusicQueueAutoSafeAddService = createImportCandidateMusicQueueAutoSafeAddService({
    recheckStore: importCandidateReleaseRecheckStore,
    getImportCandidate: importCandidateService.getImportCandidate,
    listFileDecisions: listImportCandidateFileDecisions,
    previewImportCandidateApply: importCandidateApplyPreviewService.previewImportCandidateApply,
    safeAutoAddQualityGateService: importCandidateSafeAutoAddQualityGateService,
    commitPreparedAutomaticLibraryAdd: importCandidateReleaseRecheckGuardService.commitPreparedAutomaticLibraryAdd,
    commitPreparedLibraryAddReview: importCandidateReleaseRecheckGuardService.commitPreparedLibraryAddReview,
    recordActivityEventFn,
    handleImportCandidateImportBlocker: importCandidateRecoveryService.handleImportCandidateImportBlocker,
  }),
  importCandidateAutoApplyRunService = createImportCandidateAutoApplyRunService({
    ownsRecoveryCandidate: importCandidateRecoveryService.ownsRecoveryCandidate,
    getImportCandidate: importCandidateService.getImportCandidate,
    musicQueueAutoSafeAddService: importCandidateMusicQueueAutoSafeAddService,
    handleImportCandidateImportBlocker: importCandidateRecoveryService.handleImportCandidateImportBlocker,
    previewImportCandidateApply: importCandidateApplyPreviewService.previewImportCandidateApply,
    startImportCandidateApplyRun: importCandidateApplyService.startImportCandidateApplyRun,
  }),
  importCandidateMediaInspectionService = createImportCandidateMediaInspectionService({
    assertMaintenanceWriteAllowed: () => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'import candidate media inspection',
    }),
    createOperationRun: importCandidateMediaInspectionRunStore.createOperationRun,
    getActiveRun: importCandidateMediaInspectionRunStore.getActiveRun,
    listImportCandidates: importCandidateService.listImportCandidates,
  }),
  importCandidateTranscodeService = createImportCandidateTranscodeService({
    assertMaintenanceWriteAllowed: () => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'import candidate transcode orchestration',
    }),
    buildSelectedImportCandidateSummary: importCandidateSelectionSummaryService.buildSelectedImportCandidateSummary,
    createOperationRun: importCandidateTranscodeRunStore.createOperationRun,
    getActiveRun: importCandidateTranscodeRunStore.getActiveRun,
    previewImportCandidateApply: importCandidateApplyPreviewService.previewImportCandidateApply,
  }),
  importCandidateExecutionSummaryService = createImportCandidateExecutionSummaryService({
    buildTransferSnapshot: slskdTransferSnapshotService.buildTransferSnapshot,
    findMatchingTransfers: slskdDownloadHandoffReconciliationService.findMatchingTransfers,
    importCandidateExecutionHeartbeatConfig,
    importCandidateExecutionHeartbeatState,
    importCandidateExecutionRunStore,
  }),
  importCandidateAutoSelectionService = createImportCandidateAutoSelectionService({
    listImportCandidates: importCandidateService.listImportCandidates,
    qualityPolicyService: createAcquisitionQualityPolicyService(),
    recordActivityEventFn,
    selectImportCandidate: importCandidateService.selectImportCandidate,
  }),
  importCandidateAutoDownloadRunService = createImportCandidateAutoDownloadRunService({
    getProviderStatus: slskdService.getConnectionStatus,
    startImportCandidateExecutionRun: importCandidateExecutionService.startImportCandidateExecutionRun,
  }),
  importCandidateMediaInspectionSummaryService = createImportCandidateMediaInspectionSummaryService({
    importCandidateMediaInspectionRunStore,
  }),
  importCandidateApplySummaryService = createImportCandidateApplySummaryService({
    importCandidateApplyRunStore,
  }),
  importCandidateExecutionReconciliationService = createImportCandidateExecutionReconciliationService({
    closeAbandonedPreparation: importExecutionPreparationClosureService.closeAbandonedPreparation,
    confirmDownloadHandoff: importExecutionHandoffService.confirmDownloadHandoff,
    ownsRecoveryCandidate: importCandidateRecoveryService.ownsRecoveryCandidate,
    isCurrentExecutionObservation: musicQueueRecoveryService.isCurrentExecutionObservation,
    isLibraryAddActive: async () => Boolean(await importCandidateApplyRunStore.getActiveRun()),
    recordAcceptedCandidateObservation: recordImportExecutionAcceptedObservation,
    transitionOwnedExecutionCandidate: musicQueueExecutionObservationService.transitionOwnedExecutionCandidate,
    buildImportCandidateExecutionSummary: importCandidateExecutionSummaryService.buildImportCandidateExecutionSummary,
    getImportCandidate: importCandidateService.getImportCandidate,
    handleImportCandidateDownloadFailure: importCandidateRecoveryService.handleImportCandidateDownloadFailure,
    handleImportCandidateRejectedTransfer: importCandidateRecoveryService.handleImportCandidateRejectedTransfer,
    markImportCandidateDownloadFailed: importCandidateService.markImportCandidateDownloadFailed,
    markImportCandidateDownloading: importCandidateService.markImportCandidateDownloading,
    markImportCandidateImportPending: importCandidateService.markImportCandidateImportPending,
    onDownloadCompletedFn,
    recordActivityEventFn,
    reopenImportCandidate: importCandidateService.reopenImportCandidate,
    startSafeApplyRunAfterDownloadCompleted: importCandidateAutoApplyRunService.startSafeApplyRunAfterDownloadCompleted,
    updateImportExecutionRunItem,
  }),
  importCandidateBulkReviewService = createImportCandidateBulkReviewService({
    holdImportCandidate: importCandidateService.holdImportCandidate,
    rejectImportCandidate: importCandidateService.rejectImportCandidate,
    reopenImportCandidate: importCandidateService.reopenImportCandidate,
    selectImportCandidate: importCandidateService.selectImportCandidate,
  }),
} = {}) {
  return {
    importCandidateApplyOperationService,
    importCandidateMediaInspectionRunStore,
    importCandidateMediaInspectionService,
    importCandidateMediaInspectionSummaryService,
    importCandidateMediaInspectionWorker,
    importCandidateTranscodeRunStore,
    importCandidateTranscodeService,
    importCandidateTranscodeWorker,
    importCandidateApplyRunStore,
    importCandidateApplyService,
    importCandidateAutoApplyRunService,
    importCandidateMusicQueueAutoSafeAddService,
    importCandidateApplySummaryService,
    importCandidateApplyWorker,
    importCandidateReleaseHintService,
    importCandidateBulkReviewService,
    importCandidateFileDecisionService,
    importCandidateExecutionReconciliationService,
    importCandidateExecutionHeartbeatConfig,
    importCandidateExecutionHeartbeatState,
    importCandidateExecutionRunStore,
    importCandidateExecutionService,
    importCandidateExecutionSummaryService,
    importCandidateExecutionWorker,
    importExecutionHandoffService,
    importExecutionPreProviderService,
    importExecutionPreparationClosureService,
    importCandidateDownloadAdoptionService,
    importCandidateDownloadOriginService,
    importCandidateRecoveryService,
    musicQueueRecoveryService,
    musicQueueRecoveryExecutionPolicyService,
    importCandidateAutoDownloadRunService,
    importCandidateAutoSelectionService,
    importCandidateImportPendingSummaryService,
    importCandidateReleaseAddDiagnosticsService,
    importCandidateReleaseManualSafeAddService: importCandidateReleaseManualSafeAdd,
    importCandidateReleaseSafeAddRecheckService: importCandidateReleaseSafeAddRecheck,
    importCandidateReleaseRecheckGuardService,
    importCandidateReleaseRecheckStore,
    importCandidateQualityReviewSelectionService,
    importCandidateQualityReviewScopeService,
    importCandidateApplyQueueService,
    importCandidateApplyPreviewService,
    importCandidatePreviewService,
    postApplyScanService,
    importCandidateReputationEnrichmentService,
    importCandidateSelectionSummaryService,
    importCandidateService,
    routeDependencies: {
      getDownloadOriginReview: importCandidateDownloadOriginService.getDownloadOriginReview,
      resolveDownloadOrigin: importCandidateDownloadOriginService.resolveDownloadOrigin,
      getDownloadAdoptionReview: importCandidateDownloadAdoptionService.getDownloadAdoptionReview,
      adoptExistingDownloads: importCandidateDownloadAdoptionService.adoptExistingDownloads,
      buildImportCandidateApplyRunDetail: importCandidateApplySummaryService.buildImportCandidateApplyRunDetail,
      buildImportCandidateApplySummary: importCandidateApplySummaryService.buildImportCandidateApplySummary,
      buildImportCandidateExecutionRunDetail: importCandidateExecutionSummaryService.buildImportCandidateExecutionRunDetail,
      buildImportCandidateExecutionSummary: importCandidateExecutionSummaryService.buildImportCandidateExecutionSummary,
      buildImportCandidateMediaInspectionRunDetail: importCandidateMediaInspectionSummaryService.buildImportCandidateMediaInspectionRunDetail,
      buildImportCandidateMediaInspectionSummary: importCandidateMediaInspectionSummaryService.buildImportCandidateMediaInspectionSummary,
      buildCandidateReputationSummary: importCandidateReputationEnrichmentService.buildCandidateReputationSummary,
      buildImportPendingCandidateSummary: importCandidateImportPendingSummaryService.buildImportPendingCandidateSummary,
      buildReleaseAddDiagnostics: importCandidateReleaseAddDiagnosticsService.buildReleaseAddDiagnostics,
      buildSelectedImportCandidateSummary: importCandidateSelectionSummaryService.buildSelectedImportCandidateSummary,
      bulkReviewImportCandidates: importCandidateBulkReviewService.bulkReviewImportCandidates,
      enrichCandidatesWithUploaderReputation: importCandidateReputationEnrichmentService.enrichCandidatesWithUploaderReputation,
      getImportCandidate: importCandidateService.getImportCandidate,
      holdImportCandidate: importCandidateService.holdImportCandidate,
      ingestSlskdSearchResponses: importCandidateService.ingestSlskdSearchResponses,
      listImportCandidates: importCandidateService.listImportCandidates,
      clearImportCandidateFileDecision: importCandidateFileDecisionService.clearImportCandidateFileDecision,
      previewImportCandidateApply: importCandidateApplyPreviewService.previewImportCandidateApply,
      previewImportCandidate: importCandidatePreviewService.previewImportCandidate,
      reconcileImportCandidateExecutionState: importCandidateExecutionReconciliationService.reconcileImportCandidateExecutionState,
      rejectImportCandidate: importCandidateService.rejectImportCandidate,
      reopenImportCandidate: importCandidateService.reopenImportCandidate,
      setImportCandidateFileAllowLossyDerivativeDecision: importCandidateFileDecisionService.setImportCandidateFileAllowLossyDerivativeDecision,
      setImportCandidateFileSkipDecision: importCandidateFileDecisionService.setImportCandidateFileSkipDecision,
      startImportCandidateApplyRun: importCandidateApplyService.startImportCandidateApplyRun,
      startImportCandidateMediaInspectionRun: importCandidateMediaInspectionService.startImportCandidateMediaInspectionRun,
      startImportCandidateTranscodeRun: importCandidateTranscodeService.startImportCandidateTranscodeRun,
      selectImportCandidate: importCandidateService.selectImportCandidate,
      startImportCandidateExecutionRun: importCandidateExecutionService.startImportCandidateExecutionRun,
    },
    slskdService,
  };
}
