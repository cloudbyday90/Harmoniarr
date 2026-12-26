/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */

import { createApiError } from '../auth.js';
import { createOperatorTrackAcquisitionStore } from '../metadata/operator-track-acquisition-store.js';
import { fingerprintOperatorTrackFile } from '../metadata/operator-track-file-evidence-service.js';
import { isDeepStrictEqual } from 'node:util';
import { createMetadataReadService } from '../metadata/metadata-read-service.js';
import { createOperatorArtistMonitoringStore } from '../metadata/operator-artist-monitoring-store.js';
import { createOperatorReleaseGroupSelectionStore } from '../metadata/operator-release-group-selection-store.js';
import { createOperatorTrackOverrideStore } from '../metadata/operator-track-override-store.js';
import { createLibraryReleaseReconciliationStore } from './library-release-reconciliation-store.js';
import { createLibrarySongPresenceStore } from './library-song-presence-store.js';
import { createLibraryWantedReleaseProjectionService } from './library-wanted-release-projection-service.js';
import { captureWantedSource } from './library-wanted-release-reconciliation-policy.js';
import { createWantedReceiptVerificationService } from './library-wanted-receipt-verification-service.js';
import { disabledWantedVerificationObserver } from './library-wanted-verification-observer.js';

const invalid = () => createApiError(409, 'library_wanted_projection_invalid', 'Wanted-release source could not be verified');
function capture(value) {
  const result = captureWantedSource(value);
  if (!result) throw invalid();
  return result;
}

export function createLibraryWantedReleaseReader({
  getMetadataArtist = null,
  listOperatorArtistMonitoringSnapshot = null,
  listOperatorReleaseGroupSelections = null,
  listOperatorTrackOverrides = null,
  listLibraryReleaseReconciliationsByMetadataReleaseIds = null,
  libraryWantedReleaseProjectionService = createLibraryWantedReleaseProjectionService(),
  listTrackFulfillment = null,
  listSongsInLibrary = createLibrarySongPresenceStore().listSongsInLibrary,
  listSongRequests = createOperatorTrackAcquisitionStore().readParticipantRequests,
  fingerprintTrackFile = fingerprintOperatorTrackFile,
  resolvePrivateTrackRoot,
  groupReceiptVerification,
  allowBoundedRootReads,
} = {}) {
  const receiptVerifier = createWantedReceiptVerificationService({ fingerprintTrackFile, resolvePrivateTrackRoot,
    ...(allowBoundedRootReads === undefined ? {} : { allowBoundedRootReads }),
    ...(groupReceiptVerification === undefined ? {} : { allowGroupedReceipts: groupReceiptVerification }) });
  async function readWantedReleaseProjection({ queryable, verificationObserver = disabledWantedVerificationObserver, rootReadAuthority }) {
    if (typeof queryable?.query !== 'function') throw new TypeError('Wanted projection requires a transaction queryable');
    const metadataReader = createMetadataReadService({ pool: queryable });
    const readArtist = getMetadataArtist ?? metadataReader.getArtistWantedProjection;
    const readMonitoring = listOperatorArtistMonitoringSnapshot
      ?? createOperatorArtistMonitoringStore({ getPoolFn: () => queryable }).listOperatorArtistMonitoringSnapshot;
    const readSelections = listOperatorReleaseGroupSelections
      ?? createOperatorReleaseGroupSelectionStore({ getPoolFn: () => queryable }).listOperatorReleaseGroupSelections;
    const readOverrides = listOperatorTrackOverrides
      ?? createOperatorTrackOverrideStore({ getPoolFn: () => queryable }).listOperatorTrackOverrides;
    const readAvailability = listLibraryReleaseReconciliationsByMetadataReleaseIds
      ?? createLibraryReleaseReconciliationStore({ getPoolFn: () => queryable }).listReconciliationsByMetadataReleaseIds;
    const snapshot = await verificationObserver.measure('monitoring_read', () => readMonitoring({ queryable }));
    if (!Array.isArray(snapshot)) throw invalid();
    const monitored = capture({ rows: snapshot.filter((row) => row?.isMonitored === true
      && typeof row.appUserId === 'string' && row.appUserId.length > 0
      && typeof row.metadataArtistId === 'string' && row.metadataArtistId.length > 0) }).rows;
    const results = [];
    // A transaction client executes one query at a time; do not reenter its query queue.
    for (const monitoring of monitored) {
      const { appUserId, metadataArtistId } = monitoring;
      let payload;
      try {
        payload = await verificationObserver.measure('metadata_read', () => readArtist({ artistId: metadataArtistId, queryable }));
      } catch (error) {
        if (error?.code !== 'metadata_not_found' || error?.status !== 404) throw error;
        results.push({ wantedReleases: [], source: capture({ monitoring, missingMetadataArtist: true }) });
        continue;
      }
      if (!payload || payload.artist?.id !== metadataArtistId
        || !Array.isArray(payload.releaseGroups) || !Array.isArray(payload.releases)) throw invalid();
      const artistPayload = capture({ artistPayload: payload }).artistPayload;
      const selections = capture({ rows: await verificationObserver.measure('selections_read', () => readSelections({ appUserId, metadataArtistId, queryable })) }).rows;
      const overrides = capture({ rows: await verificationObserver.measure('overrides_read', () => readOverrides({ appUserId, metadataArtistId, queryable })) }).rows;
      if (!Array.isArray(selections) || !Array.isArray(overrides)) throw invalid();
      const inputs = capture({ monitoring, artistPayload, releaseGroupSelections: selections, trackOverrides: overrides });
      const metadataReleaseIds = [...new Set((inputs.artistPayload?.releases ?? []).map((release) => release?.id)
        .filter((id) => typeof id === 'string' && id.length > 0))];
      const availability = metadataReleaseIds.length
        ? await verificationObserver.measure('availability_read', () => readAvailability({ metadataReleaseIds, queryable })) : [];
      if (!Array.isArray(availability)) throw invalid();
      const readFulfillment = listTrackFulfillment ?? createOperatorTrackAcquisitionStore({ getPoolFn: () => queryable }).listFulfillment;
      const needsTrackFulfillment = inputs.trackOverrides.some(override => override.isDesired === true);
      const receipts = needsTrackFulfillment && metadataReleaseIds.length
        ? await verificationObserver.measure('receipts_read', () => readFulfillment({ ownerId: appUserId, metadataReleaseIds, queryable })) : [];
      const trackFulfillment = [];
      const trackSources = [];
      verificationObserver.increment('receiptRows', receipts.length);
      const desired = libraryWantedReleaseProjectionService.projectWantedReleases({ appUserId, ...inputs, libraryReleaseReconciliations: availability });
      const songScopes = desired.map(row => row.evidence?.operatorTrackScope).filter(scope => scope?.mode === 'tracks');
      const songsInLibrary = songScopes.length ? await verificationObserver.measure('songs_read', () => listSongsInLibrary({
        metadataTrackIds: songScopes.flatMap(scope => scope.tracks.map(track => track.metadataTrackId)), queryable })) : [];
      const isInLibrary = scope => scope.tracks.every(track => songsInLibrary.includes(track.metadataTrackId));
      const verified = await receiptVerifier.tryVerifyGroup({ receipts, ownerId: appUserId, queryable,
        observer: verificationObserver, rootReadAuthority });
      for (const [index, receipt] of receipts.entries()) {
        const { eligible, available, currentRoot, missing } = verified?.[index]
          ?? await receiptVerifier.verify({ receipt, ownerId: appUserId, queryable, observer: verificationObserver });
        if (!eligible) continue;
        if (available) trackFulfillment.push(receipt);
        if (receipt.wantedReleaseId && receipt.importCandidateId && desired.some(row => isDeepStrictEqual(row.evidence?.operatorTrackScope, receipt.scope))) {
          const present = available || isInLibrary(receipt.scope);
          trackSources.push({ ownerId: appUserId, mediaRequestId: receipt.sourceMediaRequestId, importCandidateId: receipt.importCandidateId,
            scope: receipt.scope, available: present, currentRoot,
            ...(!present && missing && receipt.scanInvalidation?.libraryPath === receipt.files[0].libraryPath
              ? { negativeScanRunId: receipt.scanInvalidation.runId, negativeScanAcquisitionId: receipt.scanInvalidation.acquisitionId } : {}) });
        }
      }
      // Anybody's copy of a song answers this person's request for it.
      for (const scope of songScopes) {
        const available = isInLibrary(scope);
        const requests = await verificationObserver.measure('songs_read', () => listSongRequests({
          ownerIds: [appUserId], metadataReleaseId: scope.metadataReleaseId, queryable }));
        for (const { id, evidence } of requests) {
          if (!isDeepStrictEqual(evidence?.operatorArtistReconciliation?.operatorTrackScope, scope)
            || trackSources.some(source => source.mediaRequestId === id)) continue;
          if (available || evidence.operatorTrackSourceLifecycle?.importCandidateId === null) {
            trackSources.push({ ownerId: appUserId, mediaRequestId: id, importCandidateId: null, scope, available, currentRoot: null });
          }
        }
      }
      const source = capture({ ...inputs, libraryReleaseReconciliations: availability, trackFulfillment, trackSources, songsInLibrary });
      const wantedReleases = libraryWantedReleaseProjectionService.projectWantedReleases({ appUserId, ...source });
      results.push({ wantedReleases, source });
    }
    results.sort((a, b) => JSON.stringify([a.source.monitoring.appUserId, a.source.monitoring.metadataArtistId])
      .localeCompare(JSON.stringify([b.source.monitoring.appUserId, b.source.monitoring.metadataArtistId])));
    return { wantedReleases: results.flatMap((result) => result.wantedReleases), source: capture({ artists: results.map((result) => result.source) }) };
  }

  return { readWantedReleaseProjection };
}
