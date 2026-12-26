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

import { getPool } from '../database.js';
import { lockLibraryRequestProjection } from './library-request-projection-lock-store.js';
import { normalizeMetadataReleaseDateForDateColumn } from '../metadata/metadata-release-date-normalization.js';
import { createLibraryDiscoveryRequestWantedReleaseLinkStore } from './library-discovery-request-wanted-release-link-store.js';
import { isMusicQueueRediscoveryInProgress } from '../acquisition/acquisition-rediscovery-policy.js';
import { createDatabaseTransactionRunner } from '../database-transaction-service.js';
import { createMusicQueueRecoveryStore } from '../import-candidates/music-queue-recovery-store.js';

function normalizeLinkedWantedReleaseIds(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  return [...new Set(value.filter((id) => typeof id === 'string' && id.trim()).map((id) => id.trim()))];
}

function normalizeOperatorLinks(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  const linkedWantedReleaseIds = new Set();
  return value.flatMap((link) => {
    const wantedReleaseId = typeof link?.wantedReleaseId === 'string' && link.wantedReleaseId.trim()
      ? link.wantedReleaseId.trim()
      : null;
    const appUserId = typeof link?.appUserId === 'string' && link.appUserId.trim()
      ? link.appUserId.trim()
      : null;
    if (!wantedReleaseId || !appUserId || linkedWantedReleaseIds.has(wantedReleaseId)) {
      return [];
    }

    linkedWantedReleaseIds.add(wantedReleaseId);
    return [{
      appUserId,
      isDisabled: link.isDisabled === true,
      qualityPreferences: link.qualityPreferences,
      qualityProfile: typeof link.qualityProfile === 'string' ? link.qualityProfile : null,
      qualityOverride: link.qualityOverride && typeof link.qualityOverride === 'object'
        ? link.qualityOverride
        : null,
      wantedReleaseId,
      ...(link.hasOperatorTrackScope === true || link.operatorTrackScope != null ? { operatorTrackScope: link.operatorTrackScope } : {}),
    }];
  });
}

function mapDiscoveryDispatchRow(row) {
  if (!row) {
    return null;
  }

  return {
    artistName: row.artist_name ?? null,
    discoveryRequestId: row.discovery_request_id ?? null,
    evidence: row.evidence ?? {},
    lastSearchAt: row.last_search_at ?? null,
    metadataArtistId: row.metadata_artist_id,
    metadataReleaseGroupId: row.metadata_release_group_id,
    metadataReleaseId: row.metadata_release_id,
    nextSearchAfter: row.next_search_after ?? null,
    researchAttemptCount: Number.parseInt(String(row.research_attempt_count ?? 0), 10) || 0,
    releaseDate: row.release_date ?? null,
    releaseGroupTitle: row.release_group_title ?? null,
    releaseTitle: row.release_title ?? null,
    requestStatus: row.request_status ?? null,
    searchAttemptCount: Number.parseInt(String(row.search_attempt_count ?? 0), 10) || 0,
    searchMode: row.search_mode ?? null,
    operatorLinks: normalizeOperatorLinks(row.operator_links),
    ...(row.evidence?.musicQueueRediscovery?.reasonCode === 'quality_review_search_again' || row.evidence?.musicQueueRediscovery?.qualityReviewRequirement != null
      ? { qualityReviewParticipantsCurrent: row.quality_review_participants_current === true } : {}),
    wantedReleaseIds: normalizeLinkedWantedReleaseIds(row.wanted_release_ids),
    wantedReleaseId: row.wanted_release_id ?? null,
    wantedStatus: row.wanted_status ?? null,
  };
}

function mapDiscoveryRequestStateRow(row) {
  if (!row) {
    return null;
  }

  return {
    artistName: row.artist_name ?? null,
    blockedReason: row.blocked_reason ?? null,
    evidence: row.evidence ?? {},
    lastSearchAt: row.last_search_at ?? null,
    metadataArtistId: row.metadata_artist_id,
    metadataReleaseGroupId: row.metadata_release_group_id,
    metadataReleaseId: row.metadata_release_id,
    nextSearchAfter: row.next_search_after ?? null,
    releaseDate: row.release_date ?? null,
    releaseGroupTitle: row.release_group_title ?? null,
    releaseTitle: row.release_title ?? null,
    requestStatus: row.request_status ?? null,
    researchAttemptCount: Number.parseInt(String(row.research_attempt_count ?? 0), 10) || 0,
    searchAttemptCount: Number.parseInt(String(row.search_attempt_count ?? 0), 10) || 0,
    searchMode: row.search_mode ?? null,
    wantedStatus: row.wanted_status ?? null,
  };
}

const FOLDER_SETUP_RECOVERY_REASONS = Object.freeze([
  'missing_download_folder',
  'download_folder_unavailable',
]);

export function createLibraryDiscoveryRequestStore({
  getPoolFn = getPool,
  libraryDiscoveryRequestWantedReleaseLinkStore = createLibraryDiscoveryRequestWantedReleaseLinkStore(),
  withTransaction = createDatabaseTransactionRunner({ getPoolFn }),
  recoveryStore = createMusicQueueRecoveryStore({ getPoolFn }),
} = {}) {
  async function listDiscoveryRequestsByMetadataReleaseIds({ metadataReleaseIds } = {}) {
    if (!Array.isArray(metadataReleaseIds) || metadataReleaseIds.length < 1) {
      return [];
    }

    const result = await getPoolFn().query(
      `
        SELECT
          metadata_artist_id,
          metadata_release_group_id,
          metadata_release_id,
          wanted_status,
          search_mode,
          request_status,
          blocked_reason,
          release_date,
          last_search_at,
          next_search_after,
          search_attempt_count,
          research_attempt_count,
          evidence
        FROM library_discovery_requests
        WHERE metadata_release_id = ANY($1::uuid[])
        ORDER BY metadata_release_id ASC
      `,
      [metadataReleaseIds],
    );

    return result.rows.map((row) => ({
      blockedReason: row.blocked_reason ?? null,
      evidence: row.evidence ?? {},
      lastSearchAt: row.last_search_at ?? null,
      metadataArtistId: row.metadata_artist_id,
      metadataReleaseGroupId: row.metadata_release_group_id,
      metadataReleaseId: row.metadata_release_id,
      nextSearchAfter: row.next_search_after ?? null,
      researchAttemptCount: Number.parseInt(String(row.research_attempt_count ?? 0), 10) || 0,
      releaseDate: row.release_date ?? null,
      requestStatus: row.request_status ?? null,
      searchAttemptCount: Number.parseInt(String(row.search_attempt_count ?? 0), 10) || 0,
      searchMode: row.search_mode ?? null,
      wantedStatus: row.wanted_status ?? null,
    }));
  }

  async function claimNextReadyAutomaticDiscoveryRequest({
    dispatchedAt,
    nextSearchAfter,
    metadataReleaseId = null,
    runId = null,
    queryable = null,
  }) {
    const pool = queryable ?? getPoolFn();
    const scoped = metadataReleaseId != null && runId != null;
    const result = await pool.query(
      `
        WITH candidate AS (
          SELECT
            library_discovery_requests.id,
            library_discovery_requests.metadata_artist_id,
            library_discovery_requests.metadata_release_group_id,
            library_discovery_requests.metadata_release_id,
            library_discovery_requests.wanted_status,
            library_discovery_requests.search_mode,
            library_discovery_requests.request_status,
            library_discovery_requests.release_date,
            library_discovery_requests.search_attempt_count,
            library_discovery_requests.research_attempt_count,
            library_discovery_requests.evidence,
            metadata_artists.name AS artist_name,
            metadata_release_groups.title AS release_group_title,
            metadata_releases.title AS release_title,
            operator_wanted_releases.wanted_release_ids,
            operator_wanted_releases.operator_links,
            operator_wanted_releases.quality_review_participants_current
          FROM library_discovery_requests
          JOIN metadata_artists
            ON metadata_artists.id = library_discovery_requests.metadata_artist_id
          JOIN metadata_release_groups
            ON metadata_release_groups.id = library_discovery_requests.metadata_release_group_id
          JOIN metadata_releases
            ON metadata_releases.id = library_discovery_requests.metadata_release_id
          LEFT JOIN LATERAL (
            SELECT
              ARRAY_AGG(library_wanted_releases.id ORDER BY library_wanted_releases.app_user_id ASC, library_wanted_releases.id ASC)
                AS wanted_release_ids,
              BOOL_AND(NOT app_users.is_disabled AND library_wanted_releases.missing_track_count > 0
                AND COALESCE(library_wanted_releases.evidence->>'visibilityState','') <> 'ignored') AS quality_review_participants_current,
              JSONB_AGG(
                JSONB_BUILD_OBJECT(
                  'appUserId', library_wanted_releases.app_user_id,
                  'isDisabled', app_users.is_disabled,
                  'qualityPreferences', app_users.user_preferences,
                  'qualityProfile', library_wanted_releases.evidence->>'qualityProfile',
                  'operatorTrackScope', library_wanted_releases.evidence->'operatorTrackScope',
                  'hasOperatorTrackScope', library_wanted_releases.evidence?'operatorTrackScope',
                  'qualityOverride', library_discovery_request_wanted_release_links.evidence->'musicQueueQualityOverride',
                  'wantedReleaseId', library_wanted_releases.id
                )
                ORDER BY library_wanted_releases.app_user_id ASC, library_wanted_releases.id ASC
              ) AS operator_links
            FROM library_discovery_request_wanted_release_links
            JOIN library_wanted_releases
              ON library_wanted_releases.id = library_discovery_request_wanted_release_links.wanted_release_id
            JOIN app_users ON app_users.id = library_wanted_releases.app_user_id
            WHERE library_discovery_request_wanted_release_links.discovery_request_id = library_discovery_requests.id
              AND library_wanted_releases.wanted_status IN ('missing', 'partial')
          ) AS operator_wanted_releases
            ON TRUE
          WHERE library_discovery_requests.search_mode = 'automatic'
            AND library_discovery_requests.request_status = 'ready'
            AND library_discovery_requests.evidence #>> '{downloadRecoveryRediscovery,state}' IS DISTINCT FROM 'guard_refused'
            ${scoped ? `AND library_discovery_requests.metadata_release_id = $3::uuid
              AND library_discovery_requests.evidence #>> '{downloadRecoveryRediscovery,owningRunId}' = $4::text
              AND EXISTS (SELECT 1 FROM operation_runs reservation
                WHERE reservation.id = $4::uuid AND reservation.status IN ('pending','running')
                  AND reservation.operation_type = 'library_discovery_dispatch'
                  AND reservation.summary->>'triggerSource' = 'music_queue_fallback_rediscovery'
                  AND reservation.summary #>> '{musicQueueRecovery,metadataReleaseId}' = $3::text
                  AND reservation.summary #>> '{musicQueueRecovery,superseded}' IS DISTINCT FROM 'true'
                  AND reservation.summary #>> '{musicQueueRecovery,retired}' IS DISTINCT FROM 'true')`
    : `AND (library_discovery_requests.evidence #>> '{downloadRecoveryRediscovery,owningRunId}' IS NULL
                OR library_discovery_requests.evidence #>> '{downloadRecoveryRediscovery,state}' = 'completed')
              AND NOT EXISTS (SELECT 1 FROM operation_runs reservation
                WHERE reservation.status IN ('pending','running') AND reservation.operation_type = 'library_discovery_dispatch'
                  AND reservation.summary->>'triggerSource' = 'music_queue_fallback_rediscovery'
                  AND reservation.summary #>> '{musicQueueRecovery,metadataReleaseId}' = library_discovery_requests.metadata_release_id::text
                  AND reservation.summary #>> '{musicQueueRecovery,superseded}' IS DISTINCT FROM 'true'
                  AND reservation.summary #>> '{musicQueueRecovery,retired}' IS DISTINCT FROM 'true')
              AND NOT EXISTS (SELECT 1 FROM import_candidates active
                WHERE active.status IN ('selected','downloading','import_pending')
                  AND library_discovery_requests.metadata_release_id::text IN (active.normalized_payload #>> '{discoveryScope,metadataReleaseId}',
                    active.normalized_payload #>> '{requestOwnership,metadataReleaseId}')
                  AND NOT EXISTS (SELECT 1 FROM jsonb_path_query(active.normalized_payload,
                      '$.musicQueue.operatorTrackScopes[*] ? (@.scope.mode == "tracks")') AS picked
                    JOIN library_wanted_releases current_pick ON current_pick.id::text = picked->>'wantedReleaseId'
                    WHERE current_pick.evidence->'operatorTrackScope' IS DISTINCT FROM picked->'scope'))`}
            AND COALESCE(library_discovery_requests.next_search_after, $1::timestamptz) <= $1::timestamptz
          ORDER BY
            COALESCE(library_discovery_requests.evidence->>'strategy' = 'media_request_intake_ready', FALSE) DESC,
            library_discovery_requests.next_search_after ASC NULLS FIRST,
            library_discovery_requests.release_date ASC NULLS LAST,
            library_discovery_requests.metadata_release_id ASC
          FOR UPDATE OF library_discovery_requests SKIP LOCKED
          LIMIT 1
        ),
        claimed AS (
          UPDATE library_discovery_requests
          SET
            last_search_at = $1,
            next_search_after = $2,
            request_status = 'cooldown',
            blocked_reason = 'automatic_cooldown',
            evidence = COALESCE(candidate.evidence, '{}'::jsonb) || jsonb_build_object(
              'dispatchStrategy', 'slskd_search_dispatch',
              'lastDispatchAttemptedAt', $1
              ${scoped ? ", 'lastDispatchRunId', $4::text" : ''}
            ),
            updated_at = NOW()
          FROM candidate
          WHERE library_discovery_requests.id = candidate.id
          RETURNING library_discovery_requests.*
        )
        SELECT
          claimed.id AS discovery_request_id,
          claimed.metadata_artist_id,
          claimed.metadata_release_group_id,
          claimed.metadata_release_id,
          claimed.wanted_status,
          claimed.search_mode,
          claimed.request_status,
          claimed.release_date,
          claimed.last_search_at,
          claimed.next_search_after,
          claimed.search_attempt_count,
          claimed.research_attempt_count,
          claimed.evidence,
          candidate.artist_name,
          candidate.release_group_title,
          candidate.release_title,
          candidate.wanted_release_ids,
          candidate.operator_links,
          candidate.quality_review_participants_current,
          candidate.wanted_release_ids[1] AS wanted_release_id
        FROM claimed
        JOIN candidate
          ON candidate.id = claimed.id
      `,
      [dispatchedAt, nextSearchAfter, ...(scoped ? [metadataReleaseId, runId] : [])],
    );

    return mapDiscoveryDispatchRow(result.rows[0]);
  }

  async function releaseFolderSetupBlockedAutomaticDiscoveryRequests({
    limit,
    releasedAt,
  }) {
    const pool = getPoolFn();
    const result = await pool.query(
      `
        WITH eligible AS (
          SELECT id
          FROM library_discovery_requests
          WHERE search_mode = 'automatic'
            AND request_status = 'cooldown'
            AND blocked_reason = 'automatic_cooldown'
            AND evidence->'lastSearchResult'->'autoDownloadReadiness'->>'setupReason' = ANY($2::text[])
            AND evidence->'downloadRecoveryRediscovery' IS NULL
          ORDER BY
            release_date ASC NULLS LAST,
            metadata_release_id ASC
          FOR UPDATE SKIP LOCKED
          LIMIT $3::integer
        ),
        released AS (
          UPDATE library_discovery_requests
          SET
            request_status = 'ready',
            blocked_reason = NULL,
            next_search_after = $1::timestamptz,
            evidence = (
              COALESCE(library_discovery_requests.evidence, '{}'::jsonb)
              #- '{lastSearchResult,autoDownloadReadiness}'
            ) || jsonb_build_object(
              'folderSetupRecovery', jsonb_build_object(
                'schemaVersion', 1,
                'releasedAt', $1::timestamptz,
                'trigger', 'settings_folder_validation'
              )
            ),
            updated_at = NOW()
          FROM eligible
          WHERE library_discovery_requests.id = eligible.id
          RETURNING library_discovery_requests.id
        )
        SELECT COUNT(*)::integer AS released_count
        FROM released
      `,
      [releasedAt, FOLDER_SETUP_RECOVERY_REASONS, limit],
    );

    return Number.parseInt(String(result.rows[0]?.released_count ?? 0), 10) || 0;
  }

  async function markDueAutomaticDiscoveryRequestsProviderPaused({
    markedAt,
    pauseCode,
    provider = 'slskd',
  }) {
    const pool = getPoolFn();
    const result = await pool.query(
      `
        UPDATE library_discovery_requests
        SET
          evidence = COALESCE(evidence, '{}'::jsonb) || jsonb_build_object(
            'providerRecoveryPending', jsonb_build_object(
              'schemaVersion', 1,
              'provider', $2::text,
              'pauseCode', $3::text,
              'markedAt', $1::timestamptz
            )
          ),
          updated_at = NOW()
        WHERE search_mode = 'automatic'
          AND request_status = 'ready'
          AND COALESCE(next_search_after, $1::timestamptz) <= $1::timestamptz
          AND (
            evidence->'providerRecoveryPending' IS NULL
            OR evidence->'providerRecoveryPending'->>'provider' IS DISTINCT FROM $2::text
            OR evidence->'providerRecoveryPending'->>'pauseCode' IS DISTINCT FROM $3::text
          )
      `,
      [markedAt, provider, pauseCode],
    );

    return result.rowCount ?? 0;
  }

  async function consumeProviderRecoveryPending({ discoveryRequestId }) {
    if (typeof discoveryRequestId !== 'string' || !discoveryRequestId.trim()) {
      return null;
    }

    const pool = getPoolFn();
    const result = await pool.query(
      `
        UPDATE library_discovery_requests
        SET
          evidence = COALESCE(evidence, '{}'::jsonb) - 'providerRecoveryPending',
          updated_at = NOW()
        WHERE id = $1::uuid
          AND evidence ? 'providerRecoveryPending'
        RETURNING evidence->'providerRecoveryPending' AS provider_recovery
      `,
      [discoveryRequestId.trim()],
    );

    return result.rows[0]?.provider_recovery ?? null;
  }

  async function recordDiscoverySearchFailure({
    errorCode,
    errorMessage,
    metadataReleaseId,
    searchQuery,
    recoveryRunId = null,
  }) {
    const pool = getPoolFn();
    await pool.query(
      `
        UPDATE library_discovery_requests
        SET
          evidence = COALESCE(evidence, '{}'::jsonb) || jsonb_build_object(
            'dispatchStrategy', 'slskd_search_dispatch',
            'lastDispatchFailure', jsonb_build_object(
              'code', $1::text,
              'message', $2::text
            ),
            'lastSearchQuery', $3::text
          ),
          updated_at = NOW()
        WHERE metadata_release_id = $4
          ${recoveryRunId ? "AND evidence #>> '{downloadRecoveryRediscovery,owningRunId}' = $5::text AND evidence->>'lastDispatchRunId' = $5::text" : ''}
      `,
      [errorCode, errorMessage, searchQuery, metadataReleaseId, ...(recoveryRunId ? [recoveryRunId] : [])],
    );
  }

  async function markDiscoveryRequestTrackScopeBlocked({ metadataReleaseId }) {
    await getPoolFn().query(`UPDATE library_discovery_requests SET request_status='blocked',
      blocked_reason='operator_track_scope_verification_required',next_search_after=NULL,updated_at=NOW()
      WHERE metadata_release_id=$1::uuid`, [metadataReleaseId]);
  }
  async function markDiscoveryRequestQualityReviewBlocked({ claimedRequest }) {
    await getPoolFn().query(`UPDATE library_discovery_requests SET request_status='blocked',
      blocked_reason='quality_review_search_not_current',next_search_after=NULL,updated_at=NOW()
      WHERE id=$1 AND evidence->>'lastDispatchAttemptedAt'=$2 AND request_status IN ('cooldown','ready')`,
    [claimedRequest.discoveryRequestId, claimedRequest.evidence?.lastDispatchAttemptedAt]);
  }

  async function recordDiscoverySearchSuccess({
    autoDownloadReadiness = null,
    autoDownloadStart = null,
    autoSelection = null,
    candidateCount,
    fileCount,
    ingestionDiagnostics = null,
    metadataReleaseId,
    nextSearchAfter = undefined,
    searchId,
    searchAttemptCount = undefined,
    searchQuery,
    recoveryRunId = null,
    queryable = null,
  }) {
    const pool = queryable ?? getPoolFn();
    const startParameter = recoveryRunId ? 12 : 11;
    await pool.query(
      `
        UPDATE library_discovery_requests
        SET
          evidence = (${recoveryRunId ? "jsonb_set(COALESCE(evidence, '{}'::jsonb),'{downloadRecoveryRediscovery,state}','\"completed\"'::jsonb)" : "COALESCE(evidence, '{}'::jsonb)"} - 'searchContinuation') || jsonb_build_object(
            'dispatchStrategy', 'slskd_search_dispatch',
            'lastDispatchFailure', NULL,
            'lastSearchId', $1::text,
            'lastSearchQuery', $2::text,
            'lastSearchResult', jsonb_strip_nulls(jsonb_build_object(
              'observedAt', NOW(),
              'autoDownloadReadiness', $10::jsonb,
              'candidateCount', $3::integer,
              'autoSelection', $9::jsonb,
              ${autoDownloadStart != null ? `'autoDownloadStart', $${startParameter}::jsonb,` : ''}
              'fileCount', $4::integer,
              'ingestionDiagnostics', $8::jsonb,
              'sourceProvider', 'slskd'
            )),
            'lastSearchAttemptCount', COALESCE($6::integer, search_attempt_count)
          ),
          next_search_after = COALESCE($7::timestamptz, next_search_after),
          search_attempt_count = COALESCE($6::integer, search_attempt_count),
          updated_at = NOW()
        WHERE metadata_release_id = $5
          ${recoveryRunId ? "AND evidence #>> '{downloadRecoveryRediscovery,owningRunId}' = $11::text AND evidence->>'lastDispatchRunId' = $11::text" : ''}
      `,
      [
        searchId,
        searchQuery,
        candidateCount,
        fileCount,
        metadataReleaseId,
        searchAttemptCount,
        nextSearchAfter,
        ingestionDiagnostics ? JSON.stringify(ingestionDiagnostics) : null,
        autoSelection ? JSON.stringify(autoSelection) : null,
        autoDownloadReadiness ? JSON.stringify(autoDownloadReadiness) : null,
        ...(recoveryRunId ? [recoveryRunId] : []),
        ...(autoDownloadStart != null ? [JSON.stringify(autoDownloadStart)] : []),
      ],
    );
  }

  async function scheduleDownloadRecoveryRediscovery({
    failureReason = null,
    maxResearchAttemptCount,
    metadataReleaseId,
    nextSearchAfter,
    searchAttemptCount,
    sourceOperationRunId = null,
    sourceSearchId = null,
    triggeredByFailedCandidateId,
  }) {
    const pool = getPoolFn();
    const result = await pool.query(
      `
        UPDATE library_discovery_requests
        SET
          request_status = 'ready',
          blocked_reason = NULL,
          next_search_after = $2::timestamptz,
          search_attempt_count = $3::integer,
          research_attempt_count = research_attempt_count + 1,
          evidence = COALESCE(evidence, '{}'::jsonb) || jsonb_build_object(
            'downloadRecoveryRediscovery',
            jsonb_build_object(
              'failureReason', $6::text,
              'nextSearchAfter', $2::timestamptz,
              'researchAttemptCount', research_attempt_count + 1,
              'searchAttemptCount', $3::integer,
              'sourceOperationRunId', $7::text,
              'sourceSearchId', $8::text,
              'triggeredByFailedCandidateId', $5::text
            )
          ),
          updated_at = NOW()
        WHERE metadata_release_id = $1
          AND search_mode = 'automatic'
          AND research_attempt_count < $4::integer
          AND NOT (
            request_status = 'ready'
            AND next_search_after IS NOT NULL
            AND next_search_after > NOW()
            AND evidence ? 'downloadRecoveryRediscovery'
          )
        RETURNING
          metadata_artist_id,
          metadata_release_group_id,
          metadata_release_id,
          wanted_status,
          search_mode,
          request_status,
          blocked_reason,
          release_date,
          last_search_at,
          next_search_after,
          search_attempt_count,
          research_attempt_count,
          evidence
      `,
      [
        metadataReleaseId,
        nextSearchAfter,
        searchAttemptCount,
        maxResearchAttemptCount,
        triggeredByFailedCandidateId,
        failureReason,
        sourceOperationRunId,
        sourceSearchId,
      ],
    );

    return mapDiscoveryRequestStateRow(result.rows[0]);
  }

  async function getDownloadRecoveryRediscoveryState({ metadataReleaseId, queryable = null }) {
    const pool = queryable ?? getPoolFn();
    const result = await pool.query(
      `
        SELECT
          library_discovery_requests.metadata_artist_id,
          library_discovery_requests.metadata_release_group_id,
          library_discovery_requests.metadata_release_id,
          library_discovery_requests.wanted_status,
          library_discovery_requests.search_mode,
          library_discovery_requests.request_status,
          library_discovery_requests.blocked_reason,
          library_discovery_requests.release_date,
          library_discovery_requests.last_search_at,
          library_discovery_requests.next_search_after,
          library_discovery_requests.search_attempt_count,
          library_discovery_requests.research_attempt_count,
          library_discovery_requests.evidence,
          metadata_artists.name AS artist_name,
          metadata_release_groups.title AS release_group_title,
          metadata_releases.title AS release_title
        FROM library_discovery_requests
        JOIN metadata_artists
          ON metadata_artists.id = library_discovery_requests.metadata_artist_id
        JOIN metadata_release_groups
          ON metadata_release_groups.id = library_discovery_requests.metadata_release_group_id
        JOIN metadata_releases
          ON metadata_releases.id = library_discovery_requests.metadata_release_id
        WHERE library_discovery_requests.metadata_release_id = $1
        LIMIT 1
      `,
      [metadataReleaseId],
    );

    return mapDiscoveryRequestStateRow(result.rows[0]);
  }

  async function markDownloadRecoveryRediscoveryExhausted({
    failureReason = null,
    maxResearchAttemptCount,
    metadataReleaseId,
    sourceOperationRunId = null,
    sourceSearchId = null,
    triggeredByFailedCandidateId,
  }) {
    const pool = getPoolFn();
    const result = await pool.query(
      `
        WITH exhausted AS (
          UPDATE library_discovery_requests
          SET
            request_status = 'blocked',
            blocked_reason = 'download_recovery_exhausted',
            next_search_after = NULL,
            evidence = COALESCE(evidence, '{}'::jsonb) || jsonb_build_object(
              'downloadRecoveryExhausted',
              jsonb_build_object(
                'failureReason', $4::text,
                'maxResearchAttemptCount', $2::integer,
                'researchAttemptCount', research_attempt_count,
                'sourceOperationRunId', $5::text,
                'sourceSearchId', $6::text,
                'triggeredByFailedCandidateId', $3::text
              )
            ),
            updated_at = NOW()
          WHERE metadata_release_id = $1
            AND search_mode = 'automatic'
            AND research_attempt_count >= $2::integer
            AND NOT (
              request_status = 'ready'
              AND next_search_after IS NOT NULL
              AND next_search_after > NOW()
              AND evidence ? 'downloadRecoveryRediscovery'
            )
          RETURNING *
        )
        SELECT
          exhausted.metadata_artist_id,
          exhausted.metadata_release_group_id,
          exhausted.metadata_release_id,
          exhausted.wanted_status,
          exhausted.search_mode,
          exhausted.request_status,
          exhausted.blocked_reason,
          exhausted.release_date,
          exhausted.last_search_at,
          exhausted.next_search_after,
          exhausted.search_attempt_count,
          exhausted.research_attempt_count,
          exhausted.evidence,
          metadata_artists.name AS artist_name,
          metadata_release_groups.title AS release_group_title,
          metadata_releases.title AS release_title
        FROM exhausted
        JOIN metadata_artists
          ON metadata_artists.id = exhausted.metadata_artist_id
        JOIN metadata_release_groups
          ON metadata_release_groups.id = exhausted.metadata_release_group_id
        JOIN metadata_releases
          ON metadata_releases.id = exhausted.metadata_release_id
      `,
      [
        metadataReleaseId,
        maxResearchAttemptCount,
        triggeredByFailedCandidateId,
        failureReason,
        sourceOperationRunId,
        sourceSearchId,
      ],
    );

    return mapDiscoveryRequestStateRow(result.rows[0]);
  }

  async function resetDownloadRecoveryExhaustion({
    metadataReleaseId,
    resetAt,
    resetByUserId = null,
  }) {
    const pool = getPoolFn();
    const result = await pool.query(
      `
        WITH reset AS (
          UPDATE library_discovery_requests
          SET
            search_mode = 'automatic',
            request_status = 'ready',
            blocked_reason = NULL,
            last_search_at = NULL,
            next_search_after = $2::timestamptz,
            manual_requested_at = NULL,
            search_attempt_count = 0,
            research_attempt_count = 0,
            evidence = (
              COALESCE(evidence, '{}'::jsonb)
                - 'downloadRecoveryExhausted'
                - 'downloadRecoveryRediscovery'
            ) || jsonb_build_object(
              'manualDownloadRecoveryRetry',
              jsonb_build_object(
                'priorBlockedReason', blocked_reason,
                'priorResearchAttemptCount', research_attempt_count,
                'priorSearchAttemptCount', search_attempt_count,
                'resetAt', $2::timestamptz,
                'resetByUserId', $3::text
              )
            ),
            updated_at = NOW()
          WHERE metadata_release_id = $1
            AND search_mode = 'automatic'
            AND request_status = 'blocked'
            AND blocked_reason = 'download_recovery_exhausted'
          RETURNING *
        )
        SELECT
          reset.metadata_artist_id,
          reset.metadata_release_group_id,
          reset.metadata_release_id,
          reset.wanted_status,
          reset.search_mode,
          reset.request_status,
          reset.blocked_reason,
          reset.release_date,
          reset.last_search_at,
          reset.next_search_after,
          reset.search_attempt_count,
          reset.research_attempt_count,
          reset.evidence,
          metadata_artists.name AS artist_name,
          metadata_release_groups.title AS release_group_title,
          metadata_releases.title AS release_title
        FROM reset
        JOIN metadata_artists
          ON metadata_artists.id = reset.metadata_artist_id
        JOIN metadata_release_groups
          ON metadata_release_groups.id = reset.metadata_release_group_id
        JOIN metadata_releases
          ON metadata_releases.id = reset.metadata_release_id
      `,
      [metadataReleaseId, resetAt, resetByUserId],
    );

    return mapDiscoveryRequestStateRow(result.rows[0]);
  }

  async function requestMusicQueueRediscovery({
    metadataReleaseId,
    reasonCode = 'music_queue_try_again',
    requestedAt,
    requestedByUserId = null,
    wantedReleaseId = null,
    queryable = null,
    qualityReviewRequirement = null,
  }) {
    if (!queryable) return withTransaction((client) => requestMusicQueueRediscovery({ metadataReleaseId, reasonCode,
      requestedAt, requestedByUserId, wantedReleaseId, qualityReviewRequirement, queryable: client }));
    const pool = queryable ?? getPoolFn();
    const result = await pool.query(
      `
        WITH reset AS (
          UPDATE library_discovery_requests
          SET
            search_mode = 'automatic',
            request_status = 'ready',
            blocked_reason = NULL,
            last_search_at = NULL,
            next_search_after = $2::timestamptz,
            manual_requested_at = NULL,
            search_attempt_count = 0,
            research_attempt_count = 0,
            evidence = (
              COALESCE(evidence, '{}'::jsonb)
                - 'downloadRecoveryExhausted'
                - 'downloadRecoveryRediscovery'
                - 'searchExhausted'
                - 'lastDispatchFailure'
                - 'searchContinuation'
                - 'lastDispatchAttemptedAt'
            ) || jsonb_build_object(
              'musicQueueRediscovery',
              jsonb_build_object(
                'priorBlockedReason', blocked_reason,
                'priorResearchAttemptCount', research_attempt_count,
                'priorRequestStatus', request_status,
                'priorSearchAttemptCount', search_attempt_count,
                'reasonCode', $3::text,
                'requestedAt', $2::timestamptz
              ) || CASE WHEN COALESCE($6::jsonb,evidence #> '{musicQueueRediscovery,qualityReviewRequirement}') IS NULL THEN '{}'::jsonb
                ELSE jsonb_build_object('qualityReviewRequirement',COALESCE($6::jsonb,evidence #> '{musicQueueRediscovery,qualityReviewRequirement}')) END
            ),
            updated_at = NOW()
          WHERE metadata_release_id = $1
            AND search_mode = 'automatic'
            AND NOT (
              COALESCE(evidence, '{}'::jsonb) ? 'musicQueueRediscovery'
              AND request_status = ANY(ARRAY['cooldown', 'ready', 'running', 'searching'])
              AND blocked_reason IS NULL
            )
          RETURNING *
        ),
        link_intent AS (
          UPDATE library_discovery_request_wanted_release_links
          SET
            evidence = COALESCE(library_discovery_request_wanted_release_links.evidence, '{}'::jsonb) || jsonb_build_object(
              'musicQueueRediscovery',
              jsonb_build_object(
                'reasonCode', $3::text,
                'requestedAt', $2::timestamptz,
                'requestedByUserId', $4::text,
                'wantedReleaseId', $5::text
              )
            ),
            updated_at = NOW()
          FROM reset
          WHERE library_discovery_request_wanted_release_links.discovery_request_id = reset.id
            AND library_discovery_request_wanted_release_links.wanted_release_id = $5::uuid
          RETURNING library_discovery_request_wanted_release_links.wanted_release_id
        )
        SELECT
          reset.metadata_artist_id,
          reset.metadata_release_group_id,
          reset.metadata_release_id,
          reset.wanted_status,
          reset.search_mode,
          reset.request_status,
          reset.blocked_reason,
          reset.release_date,
          reset.last_search_at,
          reset.next_search_after,
          reset.search_attempt_count,
          reset.research_attempt_count,
          reset.evidence,
          metadata_artists.name AS artist_name,
          metadata_release_groups.title AS release_group_title,
          metadata_releases.title AS release_title
        FROM reset
        JOIN metadata_artists
          ON metadata_artists.id = reset.metadata_artist_id
        JOIN metadata_release_groups
          ON metadata_release_groups.id = reset.metadata_release_group_id
        JOIN metadata_releases
          ON metadata_releases.id = reset.metadata_release_id
      `,
      [metadataReleaseId, requestedAt, reasonCode, requestedByUserId, wantedReleaseId, qualityReviewRequirement ? JSON.stringify(qualityReviewRequirement) : null],
    );

    const discoveryRequest = mapDiscoveryRequestStateRow(result.rows[0]);
    if (discoveryRequest) {
      await recoveryStore.supersedeDiscoveryReservations({ metadataReleaseId, queryable });
      return {
        discoveryRequest,
        restartDisposition: 'started',
      };
    }

    const currentRequest = await getDownloadRecoveryRediscoveryState({ metadataReleaseId, queryable });
    if (!isMusicQueueRediscoveryInProgress(currentRequest)) {
      return null;
    }

    return {
      discoveryRequest: currentRequest,
      restartDisposition: 'already_queued',
    };
  }

  async function allowMusicQueueFallbackQuality({
    allowedAt,
    allowedByUserId = null,
    metadataReleaseId,
    priorQualityProfile = null,
    reasonCode = 'operator_allowed_fallback_quality',
    wantedReleaseId = null,
    queryable = null,
  }) {
    if (!queryable) return withTransaction((client) => allowMusicQueueFallbackQuality({ allowedAt, allowedByUserId,
      metadataReleaseId, priorQualityProfile, reasonCode, wantedReleaseId, queryable: client }));
    const pool = queryable ?? getPoolFn();
    const result = await pool.query(
      `
        WITH updated AS (
          UPDATE library_discovery_requests
          SET
            search_mode = 'automatic',
            request_status = 'ready',
            blocked_reason = NULL,
            last_search_at = NULL,
            next_search_after = $2::timestamptz,
            search_attempt_count = 0,
            evidence = (
              COALESCE(evidence, '{}'::jsonb)
                - 'searchExhausted'
                - 'downloadRecoveryRediscovery'
            ) || jsonb_build_object(
              'musicQueueRediscovery',
              jsonb_build_object(
                'priorBlockedReason', blocked_reason,
                'priorRequestStatus', request_status,
                'priorSearchAttemptCount', search_attempt_count,
                'reasonCode', 'quality_fallback_search_again',
                'requestedAt', $2::timestamptz
              )
            ),
            updated_at = NOW()
          WHERE metadata_release_id = $1
            AND search_mode = 'automatic'
            AND request_status IN ('blocked', 'cooldown')
            AND EXISTS (SELECT 1 FROM library_discovery_request_wanted_release_links
              WHERE discovery_request_id = library_discovery_requests.id AND wanted_release_id = $4::uuid)
          RETURNING *
        ),
        link_intent AS (
          UPDATE library_discovery_request_wanted_release_links
          SET
            evidence = COALESCE(library_discovery_request_wanted_release_links.evidence, '{}'::jsonb) || jsonb_build_object(
              'musicQueueQualityOverride',
              jsonb_build_object(
                'allowedAt', $2::timestamptz,
                'allowedByUserId', $3::text,
                'mode', 'allow_fallback_quality',
                'priorQualityProfile', $5::text,
                'reasonCode', $6::text,
                'wantedReleaseId', $4::text
              ),
              'musicQueueRediscovery',
              jsonb_build_object(
                'reasonCode', 'quality_fallback_search_again',
                'requestedAt', $2::timestamptz,
                'requestedByUserId', $3::text,
                'wantedReleaseId', $4::text
              )
            ),
            updated_at = NOW()
          FROM updated
          WHERE library_discovery_request_wanted_release_links.discovery_request_id = updated.id
            AND library_discovery_request_wanted_release_links.wanted_release_id = $4::uuid
          RETURNING library_discovery_request_wanted_release_links.wanted_release_id
        )
        SELECT
          updated.metadata_artist_id,
          updated.metadata_release_group_id,
          updated.metadata_release_id,
          updated.wanted_status,
          updated.search_mode,
          updated.request_status,
          updated.blocked_reason,
          updated.release_date,
          updated.last_search_at,
          updated.next_search_after,
          updated.search_attempt_count,
          updated.research_attempt_count,
          updated.evidence,
          metadata_artists.name AS artist_name,
          metadata_release_groups.title AS release_group_title,
          metadata_releases.title AS release_title
        FROM updated
        JOIN metadata_artists
          ON metadata_artists.id = updated.metadata_artist_id
        JOIN metadata_release_groups
          ON metadata_release_groups.id = updated.metadata_release_group_id
        JOIN metadata_releases
          ON metadata_releases.id = updated.metadata_release_id
      `,
      [
        metadataReleaseId,
        allowedAt,
        allowedByUserId,
        wantedReleaseId,
        priorQualityProfile,
        reasonCode,
      ],
    );

    const updated = mapDiscoveryRequestStateRow(result.rows[0]);
    if (updated) await recoveryStore.supersedeDiscoveryReservations({ metadataReleaseId, queryable });
    return updated;
  }

  async function markDiscoveryRequestExhausted({
    metadataReleaseId,
    reasonCode = 'discovery_search_attempts_exhausted',
    searchAttemptCount,
    searchQuery,
    recoveryRunId = null,
  }) {
    const pool = getPoolFn();
    await pool.query(
      `
        UPDATE library_discovery_requests
        SET
          request_status = 'blocked',
          blocked_reason = 'search_attempts_exhausted',
          next_search_after = NULL,
          search_attempt_count = GREATEST(search_attempt_count, COALESCE($3::integer, search_attempt_count)),
          evidence = COALESCE(evidence, '{}'::jsonb) || jsonb_build_object(
            'dispatchStrategy', 'slskd_search_dispatch',
            'lastDispatchFailure', NULL,
            'lastSearchQuery', $2::text,
            'searchExhausted', jsonb_build_object(
              'reasonCode', $4::text,
              'searchAttemptCount', GREATEST(search_attempt_count, COALESCE($3::integer, search_attempt_count))
            )
          ),
          updated_at = NOW()
        WHERE metadata_release_id = $1
          ${recoveryRunId ? "AND evidence #>> '{downloadRecoveryRediscovery,owningRunId}' = $5::text AND evidence->>'lastDispatchRunId' = $5::text" : ''}
      `,
      [metadataReleaseId, searchQuery, searchAttemptCount, reasonCode, ...(recoveryRunId ? [recoveryRunId] : [])],
    );
  }

  async function replaceLibraryDiscoveryRequests({ discoveryRequests }) {
    const pool = getPoolFn();
    const client = await pool.connect();

    try {
      await client.query('BEGIN');
      await lockLibraryRequestProjection({ queryable: client });

      const metadataReleaseIds = discoveryRequests
        .map((discoveryRequest) => discoveryRequest.metadataReleaseId)
        .filter((metadataReleaseId) => typeof metadataReleaseId === 'string' && metadataReleaseId.trim());

      if (metadataReleaseIds.length > 0) {
        await client.query(
          `
            DELETE FROM library_discovery_requests
            WHERE NOT (metadata_release_id = ANY($1::uuid[]))
          `,
          [metadataReleaseIds],
        );
      } else {
        await client.query('DELETE FROM library_discovery_requests');
      }

      for (const discoveryRequest of discoveryRequests) {
        await client.query(
          `
            INSERT INTO library_discovery_requests (
              metadata_artist_id,
              metadata_release_group_id,
              metadata_release_id,
              wanted_status,
              search_mode,
              request_status,
              blocked_reason,
              release_date,
              last_search_at,
              next_search_after,
              manual_requested_at,
              search_attempt_count,
              research_attempt_count,
              evidence,
              last_evaluated_at,
              updated_at
            )
            VALUES (
              $1,
              $2,
              $3,
              $4,
              $5,
              $6,
              $7,
              $8,
              $9,
              $10,
              $11,
              $12,
              $13,
              $14::jsonb,
              NOW(),
              NOW()
            )
            ON CONFLICT (metadata_release_id) DO UPDATE
            SET
              metadata_artist_id = EXCLUDED.metadata_artist_id,
              metadata_release_group_id = EXCLUDED.metadata_release_group_id,
              wanted_status = EXCLUDED.wanted_status,
              search_mode = EXCLUDED.search_mode,
              request_status = CASE WHEN library_discovery_requests.blocked_reason = 'recovery_scope_changed'
                THEN 'blocked' ELSE EXCLUDED.request_status END,
              blocked_reason = CASE WHEN library_discovery_requests.blocked_reason = 'recovery_scope_changed'
                THEN library_discovery_requests.blocked_reason ELSE EXCLUDED.blocked_reason END,
              release_date = EXCLUDED.release_date,
              last_search_at = EXCLUDED.last_search_at,
              next_search_after = CASE WHEN library_discovery_requests.blocked_reason = 'recovery_scope_changed'
                THEN NULL ELSE EXCLUDED.next_search_after END,
              manual_requested_at = EXCLUDED.manual_requested_at,
              search_attempt_count = EXCLUDED.search_attempt_count,
              research_attempt_count = EXCLUDED.research_attempt_count,
              evidence = CASE WHEN library_discovery_requests.blocked_reason = 'recovery_scope_changed'
                THEN library_discovery_requests.evidence ELSE EXCLUDED.evidence END,
              last_evaluated_at = EXCLUDED.last_evaluated_at,
              updated_at = EXCLUDED.updated_at
            WHERE library_discovery_requests.evidence #>> '{downloadRecoveryRediscovery,owningRunId}'
              IS NOT DISTINCT FROM EXCLUDED.evidence #>> '{downloadRecoveryRediscovery,owningRunId}'
          `,
          [
            discoveryRequest.metadataArtistId,
            discoveryRequest.metadataReleaseGroupId,
            discoveryRequest.metadataReleaseId,
            discoveryRequest.wantedStatus,
            discoveryRequest.searchMode,
            discoveryRequest.requestStatus,
            discoveryRequest.blockedReason,
            normalizeMetadataReleaseDateForDateColumn(discoveryRequest.releaseDate),
            discoveryRequest.lastSearchAt,
            discoveryRequest.nextSearchAfter,
            discoveryRequest.manualRequestedAt,
            discoveryRequest.searchAttemptCount ?? 0,
            discoveryRequest.researchAttemptCount ?? 0,
            JSON.stringify(discoveryRequest.evidence ?? {}),
          ],
        );
      }

      await libraryDiscoveryRequestWantedReleaseLinkStore.syncActiveWantedReleaseLinks({ client });

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  return {
    allowMusicQueueFallbackQuality,
    claimNextReadyAutomaticDiscoveryRequest,
    consumeProviderRecoveryPending,
    getDownloadRecoveryRediscoveryState,
    listDiscoveryRequestsByMetadataReleaseIds,
    markDueAutomaticDiscoveryRequestsProviderPaused,
    markDownloadRecoveryRediscoveryExhausted,
    markDiscoveryRequestExhausted,
    recordDiscoverySearchFailure,
    markDiscoveryRequestTrackScopeBlocked,
    markDiscoveryRequestQualityReviewBlocked,
    recordDiscoverySearchSuccess,
    releaseFolderSetupBlockedAutomaticDiscoveryRequests,
    requestMusicQueueRediscovery,
    resetDownloadRecoveryExhaustion,
    scheduleDownloadRecoveryRediscovery,
    replaceLibraryDiscoveryRequests,
  };
}
