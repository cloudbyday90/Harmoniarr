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

import { runParallelTasksAndDrain } from '../parallel-task-drain.js';
import { captureReconciliationPublicationSource } from './operator-reconciliation-publication-policy.js';
import { createApiError } from '../auth.js';
import { createLibraryDiscoveryRequestStore } from '../library/library-discovery-request-store.js';
import { createLibraryMediaRequestStore } from '../library/library-media-request-store.js';
import { createLibraryReleaseReconciliationStore } from '../library/library-release-reconciliation-store.js';
import { buildOperatorArtistEffectiveReleaseGroups } from './operator-artist-effective-state.js';
import { createOperatorArtistMonitoringService } from './operator-artist-monitoring-service.js';
import { defaultOperatorArtistMonitoringPolicy } from './operator-artist-monitoring-policy.js';
import { createOperatorArtistDesiredStateService } from './operator-artist-desired-state-service.js';
import { createOperatorArtistReconciliationRequestService } from './operator-artist-reconciliation-request-service.js';
import { createOperatorArtistReconciliationSnapshotService } from './operator-artist-reconciliation-snapshot-service.js';
import { createOperatorReleaseGroupSelectionStore } from './operator-release-group-selection-store.js';
import { createOperatorTrackOverrideStore } from './operator-track-override-store.js';
import { createMetadataReadService } from './metadata-read-service.js';
import { isReplacedSongPick } from './operator-track-scope-policy.js';

function toCount(value) {
  return Number.isInteger(value) && value >= 0 ? value : 0;
}

function countPlainObjectKeys(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.keys(value).length
    : 0;
}

function createSnapshotNotFoundError(snapshotId) {
  return createApiError(
    404,
    'operator_artist_reconciliation_snapshot_not_found',
    `The requested artist reconciliation snapshot could not be found: ${snapshotId}`,
  );
}

function createSnapshotRevisionMismatchError({ expectedSnapshotRevision, snapshotRevision }) {
  return createApiError(
    409,
    'operator_artist_reconciliation_snapshot_revision_mismatch',
    `Artist reconciliation snapshot revision mismatch: expected ${expectedSnapshotRevision}, received ${snapshotRevision}`,
  );
}

export function createOperatorArtistReconciliationExecutionService({
  getMetadataArtist = null,
  getOperatorArtistMonitoring = null,
  getOperatorArtistReconciliationSnapshotById = null,
  listActiveRequestsByMetadataReleaseIds = null,
  listDiscoveryRequestsByMetadataReleaseIds = null,
  listLibraryReleaseReconciliationsByMetadataReleaseIds = null,
  listOperatorReleaseGroupSelections = null,
  listOperatorTrackOverrides = null,
  libraryDiscoveryRequestStore = null,
  libraryMediaRequestStore = null,
  libraryReleaseReconciliationStore = null,
  metadataReadService = null,
  operatorArtistDesiredStateService = null,
  operatorArtistMonitoringService = null,
  operatorArtistReconciliationRequestService = null,
  operatorArtistReconciliationSnapshotService = null,
  operatorReleaseGroupSelectionStore = null,
  operatorTrackOverrideStore = null,
} = {}) {
  const resolvedMetadataReadService = metadataReadService ?? createMetadataReadService();
  const resolvedOperatorArtistMonitoringService = operatorArtistMonitoringService
    ?? createOperatorArtistMonitoringService();
  const resolvedOperatorArtistReconciliationSnapshotService = operatorArtistReconciliationSnapshotService
    ?? createOperatorArtistReconciliationSnapshotService();
  const resolvedOperatorReleaseGroupSelectionStore = operatorReleaseGroupSelectionStore
    ?? createOperatorReleaseGroupSelectionStore();
  const resolvedOperatorTrackOverrideStore = operatorTrackOverrideStore
    ?? createOperatorTrackOverrideStore();
  const resolvedLibraryReleaseReconciliationStore = libraryReleaseReconciliationStore
    ?? createLibraryReleaseReconciliationStore();
  const resolvedLibraryMediaRequestStore = libraryMediaRequestStore
    ?? createLibraryMediaRequestStore();
  const resolvedLibraryDiscoveryRequestStore = libraryDiscoveryRequestStore
    ?? createLibraryDiscoveryRequestStore();
  const resolvedOperatorArtistDesiredStateService = operatorArtistDesiredStateService
    ?? createOperatorArtistDesiredStateService();
  const resolvedOperatorArtistReconciliationRequestService = operatorArtistReconciliationRequestService
    ?? createOperatorArtistReconciliationRequestService();
  const readMetadataArtist = getMetadataArtist ?? resolvedMetadataReadService.getArtistWantedProjection;
  const readOperatorArtistMonitoring = getOperatorArtistMonitoring
    ?? resolvedOperatorArtistMonitoringService.getOperatorArtistMonitoring;
  const readSnapshotById = getOperatorArtistReconciliationSnapshotById
    ?? resolvedOperatorArtistReconciliationSnapshotService.getOperatorArtistReconciliationSnapshotById;
  const readActiveRequests = listActiveRequestsByMetadataReleaseIds
    ?? resolvedLibraryMediaRequestStore.listActiveRequestsByMetadataReleaseIds;
  const readDiscoveryRequests = listDiscoveryRequestsByMetadataReleaseIds
    ?? resolvedLibraryDiscoveryRequestStore.listDiscoveryRequestsByMetadataReleaseIds;
  const readLibraryReleaseReconciliations = listLibraryReleaseReconciliationsByMetadataReleaseIds
    ?? resolvedLibraryReleaseReconciliationStore.listReconciliationsByMetadataReleaseIds;
  const readReleaseSelections = listOperatorReleaseGroupSelections
    ?? resolvedOperatorReleaseGroupSelectionStore.listOperatorReleaseGroupSelections;
  const readTrackOverrides = listOperatorTrackOverrides
    ?? resolvedOperatorTrackOverrideStore.listOperatorTrackOverrides;
  const buildDesiredStatePlan = resolvedOperatorArtistDesiredStateService.buildDesiredStatePlan;
  const materializeDesiredReleaseRequests = resolvedOperatorArtistReconciliationRequestService
    .materializeDesiredReleaseRequests;

  async function executeOperatorArtistReconciliation({
    appUserId,
    metadataArtistId,
    snapshotId,
    snapshotRevision,
    workerContext = null,
    throwIfCancelled = async () => {},
  } = {}) {
    const capturedWorkerContext = structuredClone(workerContext);
    await throwIfCancelled();

    const [artistPayload, monitoring, snapshot, releaseSelections, trackOverrides] = await runParallelTasksAndDrain([
      () => readMetadataArtist({ artistId: metadataArtistId }),
      () => readOperatorArtistMonitoring({ appUserId, metadataArtistId }),
      () => readSnapshotById({ appUserId, metadataArtistId, snapshotId }),
      () => readReleaseSelections({ appUserId, metadataArtistId }),
      () => readTrackOverrides({ appUserId, metadataArtistId }),
    ]);

    if (!snapshot) {
      throw createSnapshotNotFoundError(snapshotId);
    }

    if (snapshot.snapshotRevision !== snapshotRevision) {
      throw createSnapshotRevisionMismatchError({
        expectedSnapshotRevision: snapshotRevision,
        snapshotRevision: snapshot.snapshotRevision,
      });
    }

    await throwIfCancelled();

    const resolvedMonitoring = {
      ...defaultOperatorArtistMonitoringPolicy,
      ...(monitoring ?? {}),
    };
    const resolvedReleaseSelections = Array.isArray(releaseSelections) ? releaseSelections : [];
    const resolvedTrackOverrides = Array.isArray(trackOverrides) ? trackOverrides : [];
    const publicationSource = captureReconciliationPublicationSource({ artistPayload, monitoring: resolvedMonitoring,
      releaseGroupSelections: resolvedReleaseSelections, trackOverrides: resolvedTrackOverrides, snapshot });
    const snapshotSavedAt = snapshot.updatedAt ?? snapshot.createdAt ?? null;
    const {
      effectiveReleaseGroups,
      orphanedReleaseGroupSelections,
      orphanedTrackOverrides,
    } = buildOperatorArtistEffectiveReleaseGroups({
      monitoredReleaseGroupTypes: publicationSource.monitoring.monitoredReleaseGroupTypes,
      releaseGroupSelections: publicationSource.releaseGroupSelections,
      releaseGroups: Array.isArray(publicationSource.releaseGroups) ? publicationSource.releaseGroups : [],
      releases: Array.isArray(publicationSource.releases) ? publicationSource.releases : [],
      trackOverrides: publicationSource.trackOverrides,
      trackCatalog: publicationSource.trackCatalog,
    });
    const desiredReleaseIds = [
      ...new Set(
        effectiveReleaseGroups
          .filter((releaseGroup) => (
            releaseGroup?.operatorState?.selectionState === 'selected'
            || releaseGroup?.operatorState?.selectionState === 'partial'
          ))
          .map((releaseGroup) => releaseGroup?.operatorState?.resolvedMetadataReleaseId)
          .filter((metadataReleaseId) => typeof metadataReleaseId === 'string' && metadataReleaseId.length > 0),
      ),
    ];

    const [libraryReleaseReconciliations, activeRequests, discoveryRequests] = await runParallelTasksAndDrain([
      () => readLibraryReleaseReconciliations({ metadataReleaseIds: desiredReleaseIds }),
      () => readActiveRequests({ metadataReleaseIds: desiredReleaseIds }),
      () => readDiscoveryRequests({ metadataReleaseIds: desiredReleaseIds }),
    ]);

    const reconciliationByReleaseId = new Map(
      libraryReleaseReconciliations.map((entry) => [entry.metadataReleaseId, entry]),
    );
    const activeRequestByReleaseId = new Map(
      activeRequests.filter(entry => {
        const releaseId = entry.existingMatch?.releaseId;
        const pick = effectiveReleaseGroups.find(group => group.operatorState?.resolvedMetadataReleaseId === releaseId)?.operatorState?.operatorTrackScope;
        const requestScope = entry.evidence?.operatorArtistReconciliation?.operatorTrackScope;
        // Other people's requests only cover this person when both are about the whole album.
        if (entry.requestedForUser?.id !== appUserId) return pick?.mode !== 'tracks' && requestScope?.mode !== 'tracks';
        return !isReplacedSongPick(requestScope, pick);
      }).map((entry) => [entry.existingMatch?.releaseId ?? null, entry]).filter(([key]) => key),
    );
    // A search for one song does not cover the whole album.
    const discoveryRequestByReleaseId = new Map(discoveryRequests
      .filter(entry => entry.evidence?.operatorTrackScope?.mode !== 'tracks')
      .map((entry) => [entry.metadataReleaseId, entry]),
    );
    const desiredStatePlan = buildDesiredStatePlan({
      activeRequestsByReleaseId: activeRequestByReleaseId,
      metadataArtistId,
      discoveryRequestsByReleaseId: discoveryRequestByReleaseId,
      monitoring: publicationSource.monitoring,
      releaseGroups: effectiveReleaseGroups,
      releaseReconciliationsByReleaseId: reconciliationByReleaseId,
    });
    const materializationResult = await materializeDesiredReleaseRequests({
      appUserId,
      metadataArtistId,
      artistName: publicationSource.artist.name ?? null,
      workerContext: capturedWorkerContext,
      publicationSource,
      desiredReleases: desiredStatePlan.desiredReleases,
      releaseGroups: effectiveReleaseGroups,
      snapshotId: publicationSource.snapshot.id,
      snapshotRevision: publicationSource.snapshot.snapshotRevision,
      throwIfCancelled,
    });

    const selectedReleaseGroupCount = effectiveReleaseGroups.filter(
      (releaseGroup) => releaseGroup.operatorState.selectionState === 'selected',
    ).length;
    const partialReleaseGroupCount = effectiveReleaseGroups.filter(
      (releaseGroup) => releaseGroup.operatorState.selectionState === 'partial',
    ).length;
    const unselectedReleaseGroupCount = effectiveReleaseGroups.filter(
      (releaseGroup) => releaseGroup.operatorState.selectionState === 'unselected',
    ).length;
    const desiredTrackOverrideCount = publicationSource.trackOverrides.filter((override) => override.isDesired === true).length;
    const suppressedTrackOverrideCount = publicationSource.trackOverrides.filter((override) => override.isDesired === false).length;

    return {
      appUserId,
      activeRequestBlockedCount: desiredStatePlan.summary.activeRequestBlockedCount,
      completedAt: new Date().toISOString(),
      completeBlockedCount: desiredStatePlan.summary.completeBlockedCount,
      cooldownBlockedCount: desiredStatePlan.summary.cooldownBlockedCount,
      currentAndFutureEligibleCount: desiredStatePlan.summary.currentAndFutureEligibleCount,
      desiredReleaseGroupCount: selectedReleaseGroupCount + partialReleaseGroupCount,
      desiredTrackOverrideCount,
      discoveryReconciled: materializationResult.discoveryReconciled,
      downstreamCreatedRequestCount: materializationResult.createdRequestCount,
      downstreamCreatedRequestIds: materializationResult.createdRequestIds,
      downstreamSkippedRequestCount: materializationResult.skippedRequestCount,
      downstreamEligibleReleaseCount: desiredStatePlan.summary.eligibleReleaseCount,
      duplicateBlockedCount: desiredStatePlan.summary.duplicateBlockedCount
        + materializationResult.duplicateSuppressedCount,
      downstreamDuplicateSuppressedCount: materializationResult.duplicateSuppressedCount,
      explicitDesiredReleaseCount: desiredStatePlan.summary.explicitDesiredReleaseCount,
      futureEligibleCount: desiredStatePlan.summary.futureEligibleCount,
      futureScopeBlockedCount: desiredStatePlan.summary.futureScopeBlockedCount,
      manualOnlyBlockedCount: desiredStatePlan.summary.manualOnlyBlockedCount,
      monitoredReleaseGroupTypeCount: toCount(publicationSource.monitoring?.monitoredReleaseGroupTypes?.length),
      monitoredReleaseGroupTypes: Array.isArray(publicationSource.monitoring?.monitoredReleaseGroupTypes)
        ? [...publicationSource.monitoring.monitoredReleaseGroupTypes]
        : [],
      orphanedReleaseGroupSelectionCount: orphanedReleaseGroupSelections.length,
      orphanedTrackOverrideCount: orphanedTrackOverrides.length,
      partialReleaseGroupCount,
      policyDesiredReleaseCount: desiredStatePlan.summary.policyDesiredReleaseCount,
      queuedDiscoveryCount: desiredStatePlan.summary.queuedDiscoveryCount,
      releaseGroupSelectionCount: publicationSource.releaseGroupSelections.length,
      selectionSourceMode: publicationSource.monitoring?.selectionSourceMode ?? null,
      snapshotId: publicationSource.snapshot.id,
      snapshotPayloadKeyCount: countPlainObjectKeys(publicationSource.snapshot.snapshotPayload),
      snapshotRevision: publicationSource.snapshot.snapshotRevision,
      snapshotSavedAt,
      suppressedTrackOverrideCount,
      trackOnlyBlockedCount: desiredStatePlan.summary.trackOnlyBlockedCount,
      trackScopeBlockedCount: desiredStatePlan.summary.trackScopeBlockedCount,
      trackOverrideCount: publicationSource.trackOverrides.length,
      unselectedReleaseGroupCount,
      unmonitoredBlockedCount: desiredStatePlan.summary.unmonitoredBlockedCount,
      unresolvedReleaseCount: desiredStatePlan.summary.unresolvedReleaseCount,
      wantedAutomationMode: publicationSource.monitoring?.wantedAutomationMode ?? null,
    };
  }

  return {
    executeOperatorArtistReconciliation,
  };
}
