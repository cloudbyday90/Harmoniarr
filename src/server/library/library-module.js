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

import { createArtworkSavedCoverStore } from '../artwork/artwork-saved-cover-store.js';
import { createLibraryScanSummaryService } from '../library-scan-summary-service.js';
import { createSettingsService } from '../settings-service.js';
import { loadSettings } from '../settings.js';
import { createProviderClientResolverService } from '../integrations/providers/provider-client-resolver-service.js';
import { createLibraryCatalogStore } from './library-catalog-store.js';
import { createLibraryExternalIntakeRunStore } from './library-external-intake-run-store.js';
import { createLibraryExternalIntakeService } from './library-external-intake-service.js';
import { createLibraryExternalIntakeWorker } from './library-external-intake-worker.js';
import { createLibraryExternalRequestProgressStore } from './library-external-request-progress-store.js';
import { createLibraryExternalRequestReviewStore } from './library-external-request-review-store.js';
import { createLibraryExternalRequestReviewService } from './library-external-request-review-service.js';
import { createLibraryExternalRequestDiscoveryModule } from './library-external-request-discovery-module.js';
import { createLibraryExternalRequestCollectionIntakeStore } from './library-external-request-collection-intake-store.js';
import { createLibraryExternalRequestCollectionIntakeService } from './library-external-request-collection-intake-service.js';
import { createLibraryProviderIngestExecutionRunStore } from './library-provider-ingest-execution-run-store.js';
import { createLibraryProviderIngestExecutionService } from './library-provider-ingest-execution-service.js';
import { createLibraryProviderIngestExecutionWorker } from './library-provider-ingest-execution-worker.js';
import { createLibraryProviderIngestPlanningService } from './library-provider-ingest-planning-service.js';
import { createLibraryProviderIngestRequestStore } from './library-provider-ingest-request-store.js';
import { createLibraryDiscoveryRequestService } from './library-discovery-request-service.js';
import { createLibraryDiscoveryRequestStore } from './library-discovery-request-store.js';
import { createLibraryDiscoveryDispatchService } from './library-discovery-dispatch-service.js';
import { createLibraryMusicQueueRecoveryDiscoveryService } from './library-music-queue-recovery-discovery-service.js';
import { createMusicQueueRecoveryDiscoveryHandoffService } from '../import-candidates/music-queue-recovery-discovery-handoff-service.js';
import { buildReleaseTracklistExpectations } from './candidate-track-matcher.js';
import { listMetadataTracksByReleaseId } from '../metadata/metadata-repository.js';
import { createLibraryDiscoveryRediscoveryService } from './library-discovery-rediscovery-service.js';
import { createLibraryDiscoveryFolderSetupRecoveryService } from './library-discovery-folder-setup-recovery-service.js';
import { createLibraryDiscoveryRecoveryRetryService } from './library-discovery-recovery-retry-service.js';
import { createLibraryDiscoveryRunService } from './library-discovery-run-service.js';
import { createLibraryDiscoveryRunStore } from './library-discovery-run-store.js';
import { createLibraryDiscoverySummaryService } from './library-discovery-summary-service.js';
import { createLibraryDiscoverySummaryStore } from './library-discovery-summary-store.js';
import { createLibraryDiscoveryHeartbeatState } from './library-discovery-heartbeat-state.js';
import { createLibraryDiscoveryWorker } from './library-discovery-worker.js';
import { createLibraryEmbeddedArtworkService } from './library-embedded-artwork-service.js';
import { createLibraryFileMatcherService } from './library-file-matcher-service.js';
import { createLibraryFileMatchStore } from './library-file-match-store.js';
import { createLibraryImportedTrackService } from './library-imported-track-service.js';
import { createLibraryFileMatchService } from './library-file-match-service.js';
import { createLibraryAlbumStatusService } from './library-album-status-service.js';
import { createLibraryMediaRequestFulfillmentService } from './library-media-request-fulfillment-service.js';
import { createLibraryExternalRequestCollectionReviewStore } from './library-external-request-collection-review-store.js';
import { createLibraryExternalRequestCollectionReviewService } from './library-external-request-collection-review-service.js';
import { createLibraryMediaRequestNotificationService } from './library-media-request-notification-service.js';
import { createLibraryMediaRequestPipelineService } from './library-media-request-pipeline-service.js';
import { createLibraryMediaRequestPipelineStore } from './library-media-request-pipeline-store.js';
import { createLibraryMediaRequestBulkCancelService } from './library-media-request-bulk-cancel-service.js';
import { createLibraryMediaRequestService } from './library-media-request-service.js';
import { createLibraryMediaRequestStore } from './library-media-request-store.js';
import { createLibraryOrganizeApplyRunStore } from './library-organize-apply-run-store.js';
import { createLibraryOrganizeApplyService } from './library-organize-apply-service.js';
import { createLibraryOrganizeApplyWorker } from './library-organize-apply-worker.js';
import { createLibraryOrganizeMutationService } from './library-organize-mutation-service.js';
import { createLibraryNamingService } from './library-naming-service.js';
import { createLibraryOrganizePreviewService } from './library-organize-preview-service.js';
import { createLibraryOrganizePreviewStore } from './library-organize-preview-store.js';
import { createLibraryReleaseAvailabilityStore } from './library-release-availability-store.js';
import { createLibraryReconciliationSummaryService } from './library-reconciliation-summary-service.js';
import { createLibraryReconciliationSummaryStore } from './library-reconciliation-summary-store.js';
import { createLibraryReleaseRadarService } from './library-release-radar-service.js';
import { createLibraryReleaseRadarStore } from './library-release-radar-store.js';
import { createLibraryReleaseReconciliationService } from './library-release-reconciliation-service.js';
import { createLibraryReleaseReconciliationStore } from './library-release-reconciliation-store.js';
import { createLibraryReleaseVisibilityService } from './library-release-visibility-service.js';
import { createLibraryReleaseVisibilityStore } from './library-release-visibility-store.js';
import { createLibraryReleasesService } from './library-releases-service.js';
import { createLibraryScanRunStore } from './library-scan-run-store.js';
import { createLibraryScanService } from './library-scan-service.js';
import { createLibrarySidecarArtworkService } from './library-sidecar-artwork-service.js';
import { createLibraryTagExtractionService } from './library-tag-extraction-service.js';
import { createLibraryTagSnapshotStore } from './library-tag-snapshot-store.js';
import { createLibraryTagSnapshotService } from './library-tag-snapshot-service.js';
import { createLibraryWantedReleaseService } from './library-wanted-release-service.js';
import { createLibraryWantedReleaseStore } from './library-wanted-release-store.js';
import { createLibraryWantedSummaryService } from './library-wanted-summary-service.js';
import { createLibraryWantedSummaryStore } from './library-wanted-summary-store.js';
import { createLibraryScanWorker } from './library-scan-worker.js';
import { createLibraryScanCatalogueService } from './library-scan-catalogue-service.js';
import { createLibraryScanReceiptService } from './library-scan-receipt-service.js';
import { createMediaFilesystemService } from '../media/media-filesystem-service.js';
import { createOperationRunInterruptionGate } from '../operation-run-cancellation.js';
import { createMaintenanceLockService } from '../recovery/maintenance-lock-service.js';
import { createMaintenanceLockWriteGuardService } from '../recovery/maintenance-lock-write-guard-service.js';
import { createLibraryMusicQueueRediscoveryService } from './library-music-queue-rediscovery-service.js';
import { createLibraryInitialSearchService } from './library-initial-search-service.js';
import { createLibraryFallbackQualityService } from './library-fallback-quality-service.js';
import { createSlskdSearchContinuationService } from '../slskd/slskd-search-continuation-service.js';
import { createLibraryDiscoverySearchService } from './library-discovery-search-service.js';
import { createLibraryDiscoverySearchAuthorityStore } from './library-discovery-search-authority-store.js';
import { createLibraryRequestSearchStarter } from './library-request-search-starter.js';

export function createLibraryModule({
  artworkAssignmentService = null,
  artworkIngestionService = null,
  enableTrackFallback = process.env.HARMONIARR_ENABLE_TRACK_FALLBACK === 'true',
  getAppUserById = null,
  getUserPreferencesFn = null,
  importCandidateAutoDownloadRunService = null,
  importCandidateAutoSelectionService = null,
  importCandidateService = null,
  importMusicBrainzRelease = null,
  listMusicBrainzReleaseGroupReleases = null,
  qualityReviewScopeService = null,
  onOrganizeReleaseAddedFn = null,
  onDiscoveryRequestExhaustedFn = null,
  onDownloadRecoveryExhaustedFn = null,
  onRequestCreatedFn = null,
  prefetchMonitoredArtistArtwork = null,
  recordActivityEventFn = null,
  settingsService = createSettingsService(),
  slskdService = null,
  libraryCatalogStore = createLibraryCatalogStore(),
  libraryDiscoveryRequestStore = createLibraryDiscoveryRequestStore(),
  libraryDiscoveryRequestService = createLibraryDiscoveryRequestService({
    libraryDiscoveryRequestStore,
  }),
  maintenanceLockService = createMaintenanceLockService(),
  maintenanceLockOperationPauseService = null,
  maintenanceLockWriteGuardService = createMaintenanceLockWriteGuardService({
    listActiveMaintenanceLocks: maintenanceLockService.listActiveMaintenanceLocks,
  }),
  libraryMusicQueueRecoveryDiscoveryService = createLibraryMusicQueueRecoveryDiscoveryService({
    assertMaintenanceWriteAllowed: ({ queryable } = {}) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'guarded recovery discovery', queryable,
    }),
  }),
  musicQueueRecoveryDiscoveryHandoffService = createMusicQueueRecoveryDiscoveryHandoffService({
    scopedDiscoveryService: libraryMusicQueueRecoveryDiscoveryService,
    recordDiscoverySearchSuccess: libraryDiscoveryRequestStore.recordDiscoverySearchSuccess,
    assertMaintenanceWriteAllowed: ({ queryable } = {}) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'guarded recovery search handoff', queryable,
    }),
  }),
  discoverySearchAuthorityStore = createLibraryDiscoverySearchAuthorityStore(),
  libraryDiscoverySearchService = createLibraryDiscoverySearchService({
    continuationService: createSlskdSearchContinuationService({ slskdService }), authorityStore: discoverySearchAuthorityStore,
  }),
  libraryDiscoveryDispatchService = createLibraryDiscoveryDispatchService({
    libraryDiscoverySearchService,
    discoverySearchAuthorityStore,
    enableTrackFallback,
    getReleaseTracklistExpectationsFn: async ({ metadataReleaseId }) => {
      const trackRows = await listMetadataTracksByReleaseId(metadataReleaseId);
      return buildReleaseTracklistExpectations(trackRows);
    },
    getUserPreferencesFn,
    importCandidateAutoDownloadRunService,
    importCandidateAutoSelectionService,
    importCandidateService,
    libraryDiscoveryRequestStore,
    musicQueueRecoveryDiscoveryService: libraryMusicQueueRecoveryDiscoveryService,
    musicQueueRecoveryDiscoveryHandoffService,
    loadSettingsFn: loadSettings,
    onDiscoveryRequestExhaustedFn,
    recordActivityEventFn,
    slskdService,
  }),
  libraryReleaseAvailabilityStore = createLibraryReleaseAvailabilityStore(),
  libraryMediaRequestStore = createLibraryMediaRequestStore(),
  libraryExternalRequestProgressStore = createLibraryExternalRequestProgressStore(),
  externalRequestReviewStore = createLibraryExternalRequestReviewStore(),
  externalRequestCollectionReviewStore = createLibraryExternalRequestCollectionReviewStore(),
  libraryMediaRequestFulfillmentService = createLibraryMediaRequestFulfillmentService({
    listExternalRequestCollectionsByIds: externalRequestCollectionReviewStore.listCollectionsByMediaRequestIds,
    listExternalRequestIntentsByIds: externalRequestReviewStore.listIntentsByMediaRequestIds,
    listExternalRequestProgressByIds: libraryExternalRequestProgressStore.listExternalRequestProgressByIds,
    listImportCandidatesByMetadataReleaseIds: importCandidateService?.listImportCandidatesByMetadataReleaseIds,
    listImportCandidatesBySourceMediaRequestIds: importCandidateService?.listImportCandidatesBySourceMediaRequestIds,
  }),
  libraryAlbumStatusService = createLibraryAlbumStatusService({
    mediaRequestFulfillmentService: libraryMediaRequestFulfillmentService,
    mediaRequestStore: libraryMediaRequestStore,
    releaseAvailabilityStore: libraryReleaseAvailabilityStore,
  }),
  libraryMediaRequestNotificationService = createLibraryMediaRequestNotificationService(),
  libraryMediaRequestPipelineService = null,
  libraryMediaRequestPipelineStore = createLibraryMediaRequestPipelineStore(),
  providerClientResolverService = createProviderClientResolverService(),
  libraryProviderIngestRequestStore = createLibraryProviderIngestRequestStore(),
  libraryExternalIntakeRunStore = createLibraryExternalIntakeRunStore(),
  collectionIntakeStore = createLibraryExternalRequestCollectionIntakeStore(),
  collectionIntakeService = createLibraryExternalRequestCollectionIntakeService({
    collectionStore: collectionIntakeStore,
    getAppUserById,
    mediaRequestStore: libraryMediaRequestStore,
    resolveProviderClients: providerClientResolverService.resolveProviderClients,
    isCancellationRequested: maintenanceLockOperationPauseService
      ? createOperationRunInterruptionGate({
        isCancellationRequested: collectionIntakeStore.isCancellationRequested,
        operationLabel: 'Provider collection preparation',
        operationPauseService: maintenanceLockOperationPauseService,
      }) : collectionIntakeStore.isCancellationRequested,
    assertMaintenanceWriteAllowed: ({ queryable } = {}) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'provider collection preparation', queryable,
    }),
  }),
  libraryProviderIngestPlanningService = createLibraryProviderIngestPlanningService({
    collectionIntakeService,
    mediaRequestStore: libraryMediaRequestStore,
    providerIngestRequestStore: libraryProviderIngestRequestStore,
  }),
  libraryExternalIntakeService = createLibraryExternalIntakeService({
    assertMaintenanceWriteAllowed: ({ queryable } = {}) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'library external intake planning',
      queryable,
    }),
    createOperationRun: libraryExternalIntakeRunStore.createOperationRun,
    getActiveRunByMediaRequestId: libraryExternalIntakeRunStore.getActiveRunByMediaRequestId,
    mediaRequestStore: libraryMediaRequestStore,
  }),
  libraryProviderIngestExecutionRunStore = createLibraryProviderIngestExecutionRunStore(),
  libraryProviderIngestExecutionService = createLibraryProviderIngestExecutionService({
    collectionIntakeService,
    assertMaintenanceWriteAllowed: () => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'library provider ingest execution',
    }),
    executionRunStore: libraryProviderIngestExecutionRunStore,
    mediaRequestStore: libraryMediaRequestStore,
    providerIngestRequestStore: libraryProviderIngestRequestStore,
    resolveProviderClients: providerClientResolverService.resolveProviderClients,
  }),
  libraryProviderIngestExecutionWorker = createLibraryProviderIngestExecutionWorker({
    acquireLease: libraryProviderIngestExecutionRunStore.acquireLease,
    executeProviderIngestRequests: libraryProviderIngestExecutionService.executeProviderIngestRequests,
    isCancellationRequested: maintenanceLockOperationPauseService
      ? createOperationRunInterruptionGate({
        isCancellationRequested: libraryProviderIngestExecutionRunStore.isCancellationRequested,
        operationLabel: 'Provider ingest execution',
        operationPauseService: maintenanceLockOperationPauseService,
      })
      : libraryProviderIngestExecutionRunStore.isCancellationRequested,
    markRunCancelled: libraryProviderIngestExecutionRunStore.markRunCancelled,
    markRunCompleted: libraryProviderIngestExecutionRunStore.markRunCompleted,
    markRunFailed: libraryProviderIngestExecutionRunStore.markRunFailed,
    markRunPaused: libraryProviderIngestExecutionRunStore.markRunPaused,
    markRunStarted: libraryProviderIngestExecutionRunStore.markRunStarted,
    releaseLease: libraryProviderIngestExecutionRunStore.releaseLease,
    renewLease: libraryProviderIngestExecutionRunStore.renewLease,
  }),
  libraryExternalIntakeWorker = createLibraryExternalIntakeWorker({
    acquireLease: libraryExternalIntakeRunStore.acquireLease,
    isCancellationRequested: maintenanceLockOperationPauseService
      ? createOperationRunInterruptionGate({
        isCancellationRequested: libraryExternalIntakeRunStore.isCancellationRequested,
        operationLabel: 'External provider ingest planning',
        operationPauseService: maintenanceLockOperationPauseService,
      })
      : libraryExternalIntakeRunStore.isCancellationRequested,
    markRunCancelled: libraryExternalIntakeRunStore.markRunCancelled,
    markRunCompleted: libraryExternalIntakeRunStore.markRunCompleted,
    markRunFailed: libraryExternalIntakeRunStore.markRunFailed,
    markRunPaused: libraryExternalIntakeRunStore.markRunPaused,
    markRunStarted: libraryExternalIntakeRunStore.markRunStarted,
    planExternalMediaRequest: libraryProviderIngestPlanningService.planExternalMediaRequest,
    queueExternalMediaRequestExecution: libraryProviderIngestExecutionService.queueExternalMediaRequestExecution,
    releaseLease: libraryExternalIntakeRunStore.releaseLease,
    renewLease: libraryExternalIntakeRunStore.renewLease,
  }),
  libraryRequestSearchStarter = createLibraryRequestSearchStarter(),
  libraryMediaRequestService = createLibraryMediaRequestService({
    externalIntakeService: libraryExternalIntakeService,
    getAppUserById,
    importMusicBrainzRelease,
    listMusicBrainzReleaseGroupReleases,
    mediaRequestFulfillmentService: libraryMediaRequestFulfillmentService,
    mediaRequestNotificationService: libraryMediaRequestNotificationService,
    mediaRequestStore: libraryMediaRequestStore,
    recordActivityEventFn,
    releaseAvailabilityStore: libraryReleaseAvailabilityStore,
    onRequestCreatedFn,
    onSearchNeededFn: libraryRequestSearchStarter.requestSearch,
  }),
  libraryMediaRequestBulkCancelService = createLibraryMediaRequestBulkCancelService({
    cancelMediaRequest: libraryMediaRequestService.cancelMediaRequest,
  }),
  mediaFilesystemService = createMediaFilesystemService(),
  libraryOrganizePreviewStore = createLibraryOrganizePreviewStore(),
  libraryOrganizePreviewService = createLibraryOrganizePreviewService({
    libraryNamingService: createLibraryNamingService({ loadSettingsFn: loadSettings }),
    libraryOrganizePreviewStore,
  }),
  libraryOrganizeApplyRunStore = createLibraryOrganizeApplyRunStore(),
  libraryOrganizeApplyService = createLibraryOrganizeApplyService({
    assertMaintenanceWriteAllowed: () => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'library organize apply',
    }),
    buildLibraryOrganizePreview: libraryOrganizePreviewService.buildLibraryOrganizePreview,
    createOperationRun: libraryOrganizeApplyRunStore.createOperationRun,
    getActiveRun: libraryOrganizeApplyRunStore.getActiveRun,
  }),
  libraryOrganizeMutationService = createLibraryOrganizeMutationService({
    applyExclusiveFileMutationPlan: mediaFilesystemService.applyExclusiveFileMutationPlan,
    assertMaintenanceWriteAllowed: ({ queryable }) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'library organize apply', queryable,
    }),
  }),
  libraryOrganizeApplyWorker = createLibraryOrganizeApplyWorker({
    acquireLease: libraryOrganizeApplyRunStore.acquireLease,
    applyOrganizeMutation: libraryOrganizeMutationService.applyOrganizeMutation,
    buildLibraryOrganizePreview: libraryOrganizePreviewService.buildLibraryOrganizePreview,
    createExclusiveFileMutationPlan: mediaFilesystemService.createExclusiveFileMutationPlan,
    isCancellationRequested: maintenanceLockOperationPauseService
      ? createOperationRunInterruptionGate({
        isCancellationRequested: libraryOrganizeApplyRunStore.isCancellationRequested,
        operationLabel: 'Library organize apply',
        operationPauseService: maintenanceLockOperationPauseService,
      })
      : libraryOrganizeApplyRunStore.isCancellationRequested,
    markRunCancelled: libraryOrganizeApplyRunStore.markRunCancelled,
    markRunCompleted: libraryOrganizeApplyRunStore.markRunCompleted,
    markRunFailed: libraryOrganizeApplyRunStore.markRunFailed,
    markRunPaused: libraryOrganizeApplyRunStore.markRunPaused,
    markRunStarted: libraryOrganizeApplyRunStore.markRunStarted,
    onReleaseAddedFn: onOrganizeReleaseAddedFn,
    recordActivityEventFn,
    releaseLease: libraryOrganizeApplyRunStore.releaseLease,
    renewLease: libraryOrganizeApplyRunStore.renewLease,
  }),
  libraryFileMatchStore = createLibraryFileMatchStore(),
  libraryFileMatchService = createLibraryFileMatchService({
    writeLibraryFileMatchBatch: libraryFileMatchStore.writeLibraryFileMatchBatch,
    assertMaintenanceWriteAllowed: ({ queryable }) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'library file matching', queryable,
    }),
  }),
  libraryFileMatcherService = createLibraryFileMatcherService({
    writeOwnedLibraryFileMatchBatch: libraryFileMatchService.writeOwnedLibraryFileMatchBatch,
  }),
  libraryReconciliationSummaryStore = createLibraryReconciliationSummaryStore(),
  libraryImportedTrackService = createLibraryImportedTrackService(),
  libraryReconciliationSummaryService = createLibraryReconciliationSummaryService({
    libraryReconciliationSummaryStore,
  }),
  libraryReleaseReconciliationStore = createLibraryReleaseReconciliationStore(),
  libraryReleaseReconciliationService = createLibraryReleaseReconciliationService({
    libraryReleaseReconciliationStore,
    assertMaintenanceWriteAllowed: ({ queryable }) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'library release reconciliation', queryable,
    }),
  }),
  libraryReleaseVisibilityStore = createLibraryReleaseVisibilityStore(),
  libraryReleaseVisibilityService = createLibraryReleaseVisibilityService({
    libraryReleaseVisibilityStore,
  }),
  libraryReleasesService = createLibraryReleasesService({
    libraryReleaseReconciliationStore,
  }),
  libraryReleaseRadarStore = createLibraryReleaseRadarStore(),
  libraryReleaseRadarService = createLibraryReleaseRadarService({
    libraryReleaseRadarStore,
  }),
  libraryWantedReleaseStore = createLibraryWantedReleaseStore(),
  libraryWantedReleaseService = createLibraryWantedReleaseService({
    libraryWantedReleaseStore,
    assertMaintenanceWriteAllowed: ({ queryable }) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'wanted release reconciliation', queryable,
    }),
  }),
  libraryDiscoveryHeartbeatState = createLibraryDiscoveryHeartbeatState(),
  libraryDiscoveryRunStore = createLibraryDiscoveryRunStore(),
  libraryDiscoveryWorker = createLibraryDiscoveryWorker({
    acquireLease: libraryDiscoveryRunStore.acquireLease,
    dispatchDiscoveryRequests: libraryDiscoveryDispatchService.dispatchReadyDiscoveryRequests,
    isCancellationRequested: createOperationRunInterruptionGate({
      isCancellationRequested: libraryDiscoveryRunStore.isCancellationRequested,
      operationLabel: 'Library discovery',
      operationPauseService: maintenanceLockOperationPauseService,
    }),
    markRunCancelled: libraryDiscoveryRunStore.markRunCancelled,
    markRunCompleted: libraryDiscoveryRunStore.markRunCompleted,
    markRunFailed: libraryDiscoveryRunStore.markRunFailed,
    markRunPaused: libraryDiscoveryRunStore.markRunPaused,
    markRunStarted: libraryDiscoveryRunStore.markRunStarted,
    prefetchMonitoredArtistArtwork,
    pruneOldRuns: libraryDiscoveryRunStore.pruneOldRuns,
    reconcileDiscoveryRequests: libraryDiscoveryRequestService.reconcileDiscoveryRequests,
    reconcileWantedReleases: libraryWantedReleaseService.reconcileWantedReleases,
    releaseLease: libraryDiscoveryRunStore.releaseLease,
    renewLease: libraryDiscoveryRunStore.renewLease,
  }),
  libraryDiscoveryRunService = createLibraryDiscoveryRunService({
    assertMaintenanceWriteAllowed: ({ queryable }) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'library discovery dispatch', queryable,
    }),
    createOperationRun: libraryDiscoveryRunStore.createOperationRun,
    getActiveRun: libraryDiscoveryRunStore.getActiveRun,
  }),
  libraryDiscoveryRediscoveryService = createLibraryDiscoveryRediscoveryService({
    createDiscoveryRun: libraryDiscoveryRunStore.createOperationRun,
    libraryDiscoveryRequestStore,
    onDownloadRecoveryExhaustedFn,
  }),
  libraryDiscoveryFolderSetupRecoveryService = createLibraryDiscoveryFolderSetupRecoveryService({
    libraryDiscoveryRequestStore,
    startLibraryDiscoveryRun: libraryDiscoveryRunService.startLibraryDiscoveryRun,
  }),
  libraryDiscoveryRecoveryRetryService = createLibraryDiscoveryRecoveryRetryService({
    assertMaintenanceWriteAllowed: () => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'library discovery recovery retry',
    }),
    libraryDiscoveryRequestStore,
    startLibraryDiscoveryRun: libraryDiscoveryRunService.startLibraryDiscoveryRun,
  }),
  libraryDiscoverySummaryStore = createLibraryDiscoverySummaryStore(),
  libraryDiscoverySummaryService = createLibraryDiscoverySummaryService({
    libraryDiscoveryHeartbeatState,
    libraryDiscoveryRunStore,
    libraryDiscoverySummaryStore,
  }),
  libraryWantedSummaryStore = createLibraryWantedSummaryStore(),
  libraryFallbackQualityService = getAppUserById ? createLibraryFallbackQualityService({
    allowMusicQueueFallbackQuality: libraryDiscoveryRequestStore.allowMusicQueueFallbackQuality,
    assertMaintenanceWriteAllowed: ({ queryable }) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'Missing Music fallback quality choice', queryable,
    }),
    getAppUserById, listWantedReleasesWithMetadata: libraryWantedReleaseStore.listWantedReleasesWithMetadata,
  }) : null,
  libraryMusicQueueRediscoveryService = getAppUserById ? createLibraryMusicQueueRediscoveryService({
    qualityReviewScopeService,
    onQualityReviewSearchQueued: async input => {
      try { await libraryDiscoveryRunService.startLibraryDiscoveryRun(input); }
      catch (error) { if (error?.code !== 'library_discovery_in_progress') throw error; }
    },
    assertMaintenanceWriteAllowed: ({ queryable }) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'another Missing Music search', queryable,
    }),
    getAppUserById,
    listWantedReleasesWithMetadata: libraryWantedReleaseStore.listWantedReleasesWithMetadata,
    requestMusicQueueRediscovery: libraryDiscoveryRequestStore.requestMusicQueueRediscovery,
  }) : null,
  libraryInitialSearchService = getAppUserById ? createLibraryInitialSearchService({ getAppUserById,
    listWantedReleasesWithMetadata: libraryWantedReleaseStore.listWantedReleasesWithMetadata,
    assertMaintenanceWriteAllowed: ({ queryable }) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'Missing Music initial search', queryable,
    }),
  }) : null,
  libraryWantedSummaryService = createLibraryWantedSummaryService({
    libraryWantedReleaseStore,
    libraryWantedSummaryStore,
  }),
  libraryScanRunStore = createLibraryScanRunStore(),
  libraryTagSnapshotStore = createLibraryTagSnapshotStore(),
  libraryEmbeddedArtworkService = createLibraryEmbeddedArtworkService({
    artworkAssignmentService,
    artworkIngestionService,
    listSongsOfAlbumsWithoutCover: createArtworkSavedCoverStore().listSongsOfAlbumsWithoutCover,
  }),
  librarySidecarArtworkService = createLibrarySidecarArtworkService({
    artworkAssignmentService,
    artworkIngestionService,
  }),
  libraryTagSnapshotService = createLibraryTagSnapshotService({
    writeLibraryFileTagSnapshot: libraryTagSnapshotStore.writeLibraryFileTagSnapshot,
    assertMaintenanceWriteAllowed: ({ queryable }) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'library tag snapshot', queryable,
    }),
  }),
  libraryTagExtractionService = createLibraryTagExtractionService({
    libraryEmbeddedArtworkService,
    writeOwnedLibraryFileTagSnapshot: libraryTagSnapshotService.writeOwnedLibraryFileTagSnapshot,
  }),
  libraryScanReceiptService = createLibraryScanReceiptService(),
  libraryScanCatalogueService = createLibraryScanCatalogueService({
    receiptService: libraryScanReceiptService,
    recordLibraryFiles: libraryCatalogStore.recordLibraryFiles,
    assertMaintenanceWriteAllowed: ({ queryable }) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'library scan catalogue',
      queryable,
    }),
  }),
  libraryScanWorker = createLibraryScanWorker({
    captureLibraryScanReceiptSnapshot: libraryScanCatalogueService.captureLibraryScanReceiptSnapshot,
    acquireLease: libraryScanRunStore.acquireLease,
    captureLibrarySidecarArtwork: librarySidecarArtworkService.captureSidecarArtwork,
    captureMissingAlbumCovers: libraryEmbeddedArtworkService.captureMissingAlbumCovers,
    extractLibraryFileTags: libraryTagExtractionService.extractLibraryFileTags,
    isCancellationRequested: maintenanceLockOperationPauseService
      ? createOperationRunInterruptionGate({
        isCancellationRequested: libraryScanRunStore.isCancellationRequested,
        operationLabel: 'Library scan',
        operationPauseService: maintenanceLockOperationPauseService,
      })
      : libraryScanRunStore.isCancellationRequested,
    markRunCancelled: libraryScanRunStore.markRunCancelled,
    matchLibraryFiles: libraryFileMatcherService.matchLibraryFiles,
    resolveImportedTracks: libraryImportedTrackService.resolveImportedTracks,
    reconcileDiscoveryRequests: libraryDiscoveryRequestService.reconcileDiscoveryRequests,
    reconcileLibraryReleases: libraryReleaseReconciliationService.reconcileLibraryReleases,
    reconcileWantedReleases: libraryWantedReleaseService.reconcileWantedReleases,
    markRunCompleted: libraryScanRunStore.markRunCompleted,
    markRunFailed: libraryScanRunStore.markRunFailed,
    markRunPaused: libraryScanRunStore.markRunPaused,
    markRunStarted: libraryScanRunStore.markRunStarted,
    recordLibraryScanCatalogue: libraryScanCatalogueService.recordLibraryScanCatalogue,
    releaseLease: libraryScanRunStore.releaseLease,
    renewLease: libraryScanRunStore.renewLease,
  }),
  libraryScanService = createLibraryScanService({
    assertMaintenanceWriteAllowed: () => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'library scan',
    }),
    createOperationRun: libraryScanRunStore.createOperationRun,
    getActiveRun: libraryScanRunStore.getActiveRun,
    settingsService,
  }),
  libraryScanSummaryService = createLibraryScanSummaryService({
    libraryScanRunStore,
    settingsService,
  }),
} = {}) {
  const externalRequestDiscoveryModule = createLibraryExternalRequestDiscoveryModule({
    reviewStore: externalRequestReviewStore,
    mediaRequestStore: libraryMediaRequestStore,
    getAppUserById,
    slskdService,
    importCandidateService,
    getReleaseTracklistExpectationsFn: async ({ metadataReleaseId }) => buildReleaseTracklistExpectations(await listMetadataTracksByReleaseId(metadataReleaseId)),
    operationPauseService: maintenanceLockOperationPauseService,
    assertMaintenanceWriteAllowed: ({ queryable } = {}) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'external request release discovery', queryable,
    }),
  });
  const externalRequestCollectionReviewService = createLibraryExternalRequestCollectionReviewService({
    collectionReviewStore: externalRequestCollectionReviewStore,
    collectionIntakeService,
    reviewStore: externalRequestReviewStore,
    mediaRequestStore: libraryMediaRequestStore,
    getAppUserById,
    executionRunStore: libraryProviderIngestExecutionRunStore,
    planningRunStore: libraryExternalIntakeRunStore,
    assertMaintenanceWriteAllowed: ({ queryable } = {}) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'external collection review', queryable,
    }),
  });
  const externalRequestReviewService = createLibraryExternalRequestReviewService({
    collectionReviewService: externalRequestCollectionReviewService,
    reviewStore: externalRequestReviewStore,
    mediaRequestStore: libraryMediaRequestStore,
    providerIngestRequestStore: libraryProviderIngestRequestStore,
    discoveryRunStore: externalRequestDiscoveryModule.externalRequestDiscoveryRunStore,
    planningRunStore: libraryExternalIntakeRunStore,
    executionRunStore: libraryProviderIngestExecutionRunStore,
    externalIntakeService: libraryExternalIntakeService,
    getAppUserById,
    assertMaintenanceWriteAllowed: ({ queryable } = {}) => maintenanceLockWriteGuardService.assertNoActiveWriteLocks({
      operationLabel: 'external request review', queryable,
    }),
  });
  const resolvedLibraryMediaRequestPipelineService = libraryMediaRequestPipelineService
    ?? createLibraryMediaRequestPipelineService({
      getReadableMediaRequest: libraryMediaRequestService.getReadableMediaRequest,
      pipelineStore: libraryMediaRequestPipelineStore,
    });

  return {
    collectionIntakeService,
    collectionIntakeStore,
    ...externalRequestDiscoveryModule,
    externalRequestCollectionReviewService,
    externalRequestCollectionReviewStore,
    externalRequestReviewService,
    externalRequestReviewStore,
    libraryCatalogStore,
    libraryDiscoveryDispatchService,
    libraryMusicQueueRecoveryDiscoveryService,
    musicQueueRecoveryDiscoveryHandoffService,
    libraryDiscoveryFolderSetupRecoveryService,
    libraryDiscoveryHeartbeatState,
    libraryDiscoveryRunService,
    libraryDiscoveryRunStore,
    libraryDiscoveryRecoveryRetryService,
    libraryDiscoveryRediscoveryService,
    libraryDiscoveryRequestService,
    libraryDiscoveryRequestStore,
    libraryDiscoverySummaryService,
    libraryDiscoverySummaryStore,
    libraryDiscoveryWorker,
    libraryEmbeddedArtworkService,
    libraryFileMatcherService,
    libraryFileMatchStore,
    libraryFileMatchService,
    libraryExternalIntakeRunStore,
    libraryExternalIntakeService,
    libraryExternalIntakeWorker,
    libraryMediaRequestService,
    libraryMediaRequestBulkCancelService,
    libraryMediaRequestPipelineService: resolvedLibraryMediaRequestPipelineService,
    libraryMediaRequestPipelineStore,
    libraryMediaRequestStore,
    libraryMusicQueueRediscoveryService,
    libraryQualityReviewSearchWorker: libraryMusicQueueRediscoveryService?.qualityReviewSearch?.worker,
    libraryInitialSearchService,
    libraryFallbackQualityService,
    libraryOrganizeApplyRunStore,
    libraryOrganizeApplyService,
    libraryOrganizeApplyWorker,
    libraryOrganizeMutationService,
    libraryOrganizePreviewService,
    libraryOrganizePreviewStore,
    providerClientResolverService,
    libraryProviderIngestExecutionRunStore,
    libraryProviderIngestExecutionService,
    libraryProviderIngestExecutionWorker,
    libraryProviderIngestPlanningService,
    libraryProviderIngestRequestStore,
    libraryAlbumStatusService,
    libraryReleaseAvailabilityStore,
    libraryRequestSearchStarter,
    libraryReconciliationSummaryService,
    libraryReconciliationSummaryStore,
    libraryReleaseReconciliationService,
    libraryReleaseReconciliationStore,
    libraryReleaseVisibilityService,
    libraryReleaseVisibilityStore,
    libraryReleasesService,
    libraryScanRunStore,
    libraryScanService,
    libraryScanSummaryService,
    librarySidecarArtworkService,
    libraryTagExtractionService,
    libraryTagSnapshotStore,
    libraryTagSnapshotService,
    libraryWantedReleaseService,
    libraryWantedReleaseStore,
    libraryWantedSummaryService,
    libraryWantedSummaryStore,
    libraryScanCatalogueService,
    libraryScanWorker,
    routeDependencies: {
      externalRequestCollectionReviewService,
      externalRequestReviewService,
      buildAlbumStatuses: libraryAlbumStatusService.buildAlbumStatuses,
      buildLibraryDiscoveryRunDetail: libraryDiscoverySummaryService.buildLibraryDiscoveryRunDetail,
      buildLibraryDiscoverySummary: libraryDiscoverySummaryService.buildLibraryDiscoverySummary,
      buildLibraryFilterOptions: libraryReleasesService.buildLibraryFilterOptions,
      buildLibraryOrganizePreview: libraryOrganizePreviewService.buildLibraryOrganizePreview,
      buildLibraryReleases: libraryReleasesService.buildLibraryReleases,
      buildLibraryWantedReleases: libraryWantedSummaryService.buildLibraryWantedReleases,
      buildReleaseRadar: libraryReleaseRadarService.buildReleaseRadar,
      buildMediaRequestDetail: libraryMediaRequestService.buildMediaRequestDetail,
      buildMediaRequestPipeline: resolvedLibraryMediaRequestPipelineService.buildPipeline,
      buildMediaRequestSummary: libraryMediaRequestService.buildMediaRequestSummary,
      bulkCancelMediaRequests: libraryMediaRequestBulkCancelService.bulkCancelMediaRequests,
      buildLibraryReconciliationSummary: libraryReconciliationSummaryService.buildLibraryReconciliationSummary,
      buildLibraryScanRunDetail: libraryScanSummaryService.buildLibraryScanRunDetail,
      buildLibraryWantedSummary: libraryWantedSummaryService.buildLibraryWantedSummary,
      cancelMediaRequest: libraryMediaRequestService.cancelMediaRequest,
      createMediaRequest: libraryMediaRequestService.createMediaRequest,
      getMediaRequestReassignmentHistory: libraryMediaRequestService.getMediaRequestReassignmentHistory,
      listMediaRequestEventsPage: libraryMediaRequestService.listMediaRequestEventsPage,
      listMediaRequests: libraryMediaRequestService.listMediaRequests,
      reassignMediaRequest: libraryMediaRequestService.reassignMediaRequest,
      retryDownloadRecoveryDiscoveryRequest: libraryDiscoveryRecoveryRetryService.retryDownloadRecoveryDiscoveryRequest,
      setLibraryReleaseVisibility: libraryReleaseVisibilityService.setLibraryReleaseVisibility,
      startLibraryOrganizeApplyRun: libraryOrganizeApplyService.startLibraryOrganizeApplyRun,
      startLibraryDiscoveryRun: libraryDiscoveryRunService.startLibraryDiscoveryRun,
      startLibraryScan: libraryScanService.startLibraryScan,
    },
  };
}
