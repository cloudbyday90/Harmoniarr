/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */

// While an album is being fetched, no second search may start for it, and nobody
// new joins that attempt: it was made for the people who were waiting at the time.
// Everyone shares one music folder, so latecomers get the album when it arrives.

/** SQL: whether a download for this release is running, unless the person has since dropped the song. */
export const isDownloadRunning = releaseIdSql => `EXISTS (SELECT 1 FROM import_candidates active
  WHERE active.status IN ('selected','downloading','import_pending')
    AND ${releaseIdSql}::text IN (active.normalized_payload #>> '{discoveryScope,metadataReleaseId}',
      active.normalized_payload #>> '{requestOwnership,metadataReleaseId}')
    AND NOT EXISTS (SELECT 1 FROM jsonb_path_query(active.normalized_payload,
        '$.musicQueue.operatorTrackScopes[*] ? (@.scope.mode == "tracks")') AS picked
      LEFT JOIN library_wanted_releases current_pick ON current_pick.id::text = picked->>'wantedReleaseId'
      WHERE picked ? 'wantedReleaseId' AND current_pick.evidence->'operatorTrackScope' IS DISTINCT FROM picked->'scope'))`;

/** SQL: whether another search is already planned for this release after a failed download. */
export const isNextSearchPlanned = releaseIdSql => `EXISTS (SELECT 1 FROM operation_runs reservation
  WHERE reservation.status IN ('pending','running') AND reservation.operation_type = 'library_discovery_dispatch'
    AND reservation.summary->>'triggerSource' = 'music_queue_fallback_rediscovery'
    AND reservation.summary #>> '{musicQueueRecovery,metadataReleaseId}' = ${releaseIdSql}::text
    AND reservation.summary #>> '{musicQueueRecovery,superseded}' IS DISTINCT FROM 'true'
    AND reservation.summary #>> '{musicQueueRecovery,retired}' IS DISTINCT FROM 'true')`;

/** SQL: whether this search has been sent and is still waiting for answers. */
export const isSearchRunning = evidenceSql => `COALESCE(${evidenceSql} #>> '{searchContinuation,state}' = 'pending', FALSE)`;

/** SQL: whether a running download was started for this wanted release. */
export const isRecipientOfRunningDownload = wantedIdSql => `EXISTS (SELECT 1 FROM import_candidates active
  WHERE active.status IN ('selected','downloading','import_pending')
    AND (active.normalized_payload #>> '{musicQueue,wantedReleaseId}' = ${wantedIdSql}::text
      OR COALESCE(active.normalized_payload #> '{musicQueue,wantedReleaseIds}', '[]'::jsonb) ? ${wantedIdSql}::text))`;
