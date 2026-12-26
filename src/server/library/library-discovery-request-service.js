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

import { isDeepStrictEqual } from 'node:util';
import { getPool } from '../database.js';
import { getSearchContinuationRecoveryMessage } from '../../shared/search-continuation-recovery.js';
import {
  normalizeMetadataReleaseDateForDateColumn,
  parseMetadataReleaseDateInstant,
} from '../metadata/metadata-release-date-normalization.js';
import { createLibraryDiscoveryRequestStore } from './library-discovery-request-store.js';
import { isForPickedSongs, isSongDownloading } from './library-discovery-search-kind-sql.js';
import { isSupportedOperatorTrackScope, OPERATOR_TRACK_SCOPE_BLOCKER } from '../metadata/operator-track-scope-policy.js';

const defaultAutomaticCooldownMs = 6 * 60 * 60 * 1000;
const exhaustedBlockedReason = 'search_attempts_exhausted';
const downloadRecoveryExhaustedBlockedReason = 'download_recovery_exhausted';
const exhaustedSearchAttemptCount = 3;

function toNonNegativeInteger(value) {
  const parsed = Number.parseInt(String(value ?? 0), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function toIsoStringOrNull(value) {
  if (!value) {
    return null;
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function buildCooldownDeadline(lastSearchAt, cooldownMs) {
  if (!lastSearchAt) {
    return null;
  }

  const date = new Date(lastSearchAt);
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return new Date(date.getTime() + cooldownMs);
}

function resolvePendingDownloadRecoveryRediscovery({ now, priorEvidence }) {
  const rediscovery = priorEvidence.downloadRecoveryRediscovery;
  if (!rediscovery || typeof rediscovery !== 'object' || Array.isArray(rediscovery)) {
    return null;
  }

  const nextSearchAfter = toIsoStringOrNull(rediscovery.nextSearchAfter);
  if (!nextSearchAfter) {
    return null;
  }

  const deadline = new Date(nextSearchAfter);
  if (deadline.getTime() <= now.getTime()) {
    return null;
  }

  return {
    nextSearchAfter,
    rediscovery,
  };
}

function resolveAutomaticState({ cooldownDeadline, now, releaseDateDeadline }) {
  if (releaseDateDeadline && releaseDateDeadline.getTime() > now.getTime()) {
    return {
      blockedReason: 'release_date_pending',
      nextSearchAfter: releaseDateDeadline.toISOString(),
      requestStatus: 'blocked',
      strategy: 'release_date_gate',
    };
  }

  if (cooldownDeadline && cooldownDeadline.getTime() > now.getTime()) {
    return {
      blockedReason: 'automatic_cooldown',
      nextSearchAfter: cooldownDeadline.toISOString(),
      requestStatus: 'cooldown',
      strategy: 'cooldown_gate',
    };
  }

  return {
    blockedReason: null,
    nextSearchAfter: now.toISOString(),
    requestStatus: 'ready',
    strategy: 'eligible_now',
  };
}

function isIsoAfter(left, right) {
  if (!left || !right) return false;
  const leftTime = new Date(left).getTime();
  const rightTime = new Date(right).getTime();
  return Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime > rightTime;
}

function shouldPrioritizeRequestIntake({ priorEvidence, row, searchAttemptCount }) {
  if (!row.source_media_request_id) return false;

  const sourceRequestedAt = toIsoStringOrNull(row.source_requested_at);
  const lastSearchAt = toIsoStringOrNull(row.last_search_at);
  if (!lastSearchAt) return true;
  if (isIsoAfter(sourceRequestedAt, lastSearchAt)) return true;

  const hasRecordedSearchOutcome = Boolean(priorEvidence.lastSearchResult || priorEvidence.searchExhausted);
  const hasRecordedFailure = Boolean(priorEvidence.lastDispatchFailure);
  return searchAttemptCount === 0 && !hasRecordedSearchOutcome && !hasRecordedFailure;
}

/** Whether the kept search history is about something else: another song, or the album instead of a song. */
function isSearchForSomethingElse(row) {
  if (!row.prior_evidence) return false;
  const previous = row.prior_evidence.operatorTrackScope ?? null;
  const current = row.source_track_scope ?? null;
  const isPick = scope => scope != null && scope.mode !== 'release';
  return (isPick(previous) || isPick(current)) && (row.search_mode ?? 'automatic') === 'automatic'
    && row.blocked_reason !== 'recovery_scope_changed' && row.prior_evidence.downloadRecoveryRediscovery?.owningRunId == null
    && !isDeepStrictEqual(previous, current);
}

function mapDiscoveryRow(sourceRow, { automaticCooldownMs, now }) {
  const row = isSearchForSomethingElse(sourceRow) ? { ...sourceRow, blocked_reason: null, prior_evidence: null, last_search_at: null,
    search_attempt_count: 0, research_attempt_count: 0 } : sourceRow;
  const searchMode = row.search_mode ?? 'automatic';
  const researchAttemptCount = toNonNegativeInteger(row.research_attempt_count);
  const searchAttemptCount = toNonNegativeInteger(row.search_attempt_count);
  const hasTrackScope = row.has_source_track_scope === true || row.source_track_scope != null;
  const priorEvidence = row.prior_evidence && typeof row.prior_evidence === 'object'
    ? { ...row.prior_evidence }
    : {};
  if (!hasTrackScope) delete priorEvidence.operatorTrackScope;
  const requestSourceEvidence = {};
  if (hasTrackScope) requestSourceEvidence.operatorTrackScope = row.source_track_scope;
  if (row.source_media_request_id) {
    requestSourceEvidence.sourceMediaRequestId = row.source_media_request_id;
  }
  if (row.source_request_kind) {
    requestSourceEvidence.sourceRequestKind = row.source_request_kind;
  }
  if (row.source_requested_by_user_id) {
    requestSourceEvidence.sourceRequestedByUserId = row.source_requested_by_user_id;
  }
  const sourceRequestedForUserId = row.source_requested_for_user_id ?? row.source_requested_by_user_id ?? null;
  if (sourceRequestedForUserId) {
    requestSourceEvidence.sourceRequestedForUserId = sourceRequestedForUserId;
  }
  const sourceRequestedAt = toIsoStringOrNull(row.source_requested_at);
  if (sourceRequestedAt) {
    requestSourceEvidence.sourceRequestedAt = sourceRequestedAt;
  }
  const releaseDate = normalizeMetadataReleaseDateForDateColumn(row.release_date);
  const releaseDateDeadline = parseMetadataReleaseDateInstant(row.release_date);
  const cooldownDeadline = buildCooldownDeadline(row.last_search_at, automaticCooldownMs);
  if (hasTrackScope && !isSupportedOperatorTrackScope(row.source_track_scope)) {
    return { blockedReason: OPERATOR_TRACK_SCOPE_BLOCKER, evidence: { ...priorEvidence, ...requestSourceEvidence },
      lastSearchAt: toIsoStringOrNull(row.last_search_at), manualRequestedAt: toIsoStringOrNull(row.manual_requested_at),
      metadataArtistId: row.metadata_artist_id, metadataReleaseGroupId: row.metadata_release_group_id,
      metadataReleaseId: row.metadata_release_id, releaseDate, wantedStatus: row.wanted_status, searchMode,
      nextSearchAfter: null, requestStatus: 'blocked', researchAttemptCount, searchAttemptCount };
  }

  if (row.blocked_reason === 'recovery_scope_changed' || priorEvidence.downloadRecoveryRediscovery?.state === 'guard_refused') {
    return {
      blockedReason: 'recovery_scope_changed', evidence: priorEvidence,
      lastSearchAt: toIsoStringOrNull(row.last_search_at), manualRequestedAt: toIsoStringOrNull(row.manual_requested_at),
      metadataArtistId: row.metadata_artist_id, metadataReleaseGroupId: row.metadata_release_group_id,
      metadataReleaseId: row.metadata_release_id, releaseDate, wantedStatus: row.wanted_status, searchMode,
      nextSearchAfter: null, requestStatus: 'blocked', researchAttemptCount, searchAttemptCount,
    };
  }

  if (searchMode === 'automatic' && (getSearchContinuationRecoveryMessage(row.blocked_reason)
    || row.blocked_reason === 'quality_review_search_not_current')) {
    return {
      blockedReason: row.blocked_reason, evidence: priorEvidence,
      lastSearchAt: toIsoStringOrNull(row.last_search_at), manualRequestedAt: toIsoStringOrNull(row.manual_requested_at),
      metadataArtistId: row.metadata_artist_id, metadataReleaseGroupId: row.metadata_release_group_id,
      metadataReleaseId: row.metadata_release_id, releaseDate, wantedStatus: row.wanted_status, searchMode,
      nextSearchAfter: null, requestStatus: 'blocked', researchAttemptCount, searchAttemptCount,
    };
  }

  if (searchMode === 'manual') {
    return {
      blockedReason: null,
      evidence: {
        ...priorEvidence,
        ...requestSourceEvidence,
        priorBlockedReason: row.blocked_reason ?? null,
        strategy: 'manual_override',
        wantedStrategy: row.wanted_strategy ?? null,
      },
      lastSearchAt: toIsoStringOrNull(row.last_search_at),
      manualRequestedAt: toIsoStringOrNull(row.manual_requested_at) ?? now.toISOString(),
      metadataArtistId: row.metadata_artist_id,
      metadataReleaseGroupId: row.metadata_release_group_id,
      metadataReleaseId: row.metadata_release_id,
      nextSearchAfter: now.toISOString(),
      releaseDate,
      requestStatus: 'ready',
      researchAttemptCount,
      searchAttemptCount: 0,
      searchMode,
      wantedStatus: row.wanted_status,
    };
  }

  if (row.blocked_reason === exhaustedBlockedReason || searchAttemptCount >= exhaustedSearchAttemptCount) {
    return {
      blockedReason: exhaustedBlockedReason,
      evidence: {
        ...priorEvidence,
        ...requestSourceEvidence,
        priorBlockedReason: row.blocked_reason ?? null,
        searchExhausted: {
          reasonCode: priorEvidence.searchExhausted?.reasonCode ?? 'discovery_search_attempts_exhausted',
          searchAttemptCount: Math.max(searchAttemptCount, exhaustedSearchAttemptCount),
        },
        strategy: 'search_attempts_exhausted',
        wantedStrategy: row.wanted_strategy ?? null,
      },
      lastSearchAt: toIsoStringOrNull(row.last_search_at),
      manualRequestedAt: toIsoStringOrNull(row.manual_requested_at),
      metadataArtistId: row.metadata_artist_id,
      metadataReleaseGroupId: row.metadata_release_group_id,
      metadataReleaseId: row.metadata_release_id,
      nextSearchAfter: null,
      releaseDate,
      requestStatus: 'blocked',
      researchAttemptCount,
      searchAttemptCount: Math.max(searchAttemptCount, exhaustedSearchAttemptCount),
      searchMode,
      wantedStatus: row.wanted_status,
    };
  }

  if (row.blocked_reason === downloadRecoveryExhaustedBlockedReason) {
    return {
      blockedReason: downloadRecoveryExhaustedBlockedReason,
      evidence: {
        ...priorEvidence,
        ...requestSourceEvidence,
        priorBlockedReason: row.blocked_reason ?? null,
        strategy: 'download_recovery_exhausted',
        wantedStrategy: row.wanted_strategy ?? null,
      },
      lastSearchAt: toIsoStringOrNull(row.last_search_at),
      manualRequestedAt: toIsoStringOrNull(row.manual_requested_at),
      metadataArtistId: row.metadata_artist_id,
      metadataReleaseGroupId: row.metadata_release_group_id,
      metadataReleaseId: row.metadata_release_id,
      nextSearchAfter: null,
      releaseDate,
      requestStatus: 'blocked',
      researchAttemptCount,
      searchAttemptCount,
      searchMode,
      wantedStatus: row.wanted_status,
    };
  }

  const pendingDownloadRecoveryRediscovery = resolvePendingDownloadRecoveryRediscovery({
    now,
    priorEvidence,
  });
  if (pendingDownloadRecoveryRediscovery) {
    return {
      blockedReason: null,
      evidence: {
        ...priorEvidence,
        ...requestSourceEvidence,
        priorBlockedReason: row.blocked_reason ?? null,
        strategy: 'download_recovery_rediscovery',
        wantedStrategy: row.wanted_strategy ?? null,
      },
      lastSearchAt: toIsoStringOrNull(row.last_search_at),
      manualRequestedAt: toIsoStringOrNull(row.manual_requested_at),
      metadataArtistId: row.metadata_artist_id,
      metadataReleaseGroupId: row.metadata_release_group_id,
      metadataReleaseId: row.metadata_release_id,
      nextSearchAfter: pendingDownloadRecoveryRediscovery.nextSearchAfter,
      releaseDate,
      requestStatus: 'ready',
      researchAttemptCount,
      searchAttemptCount,
      searchMode,
      wantedStatus: row.wanted_status,
    };
  }

  if (shouldPrioritizeRequestIntake({ priorEvidence, row, searchAttemptCount })) {
    return {
      blockedReason: null,
      evidence: {
        ...priorEvidence,
        ...requestSourceEvidence,
        automaticCooldownMs,
        cooldownDeadline: cooldownDeadline?.toISOString() ?? null,
        priorBlockedReason: row.blocked_reason ?? null,
        releaseDateGate: releaseDateDeadline?.toISOString() ?? null,
        strategy: 'media_request_intake_ready',
        wantedStrategy: row.wanted_strategy ?? null,
      },
      lastSearchAt: toIsoStringOrNull(row.last_search_at),
      manualRequestedAt: toIsoStringOrNull(row.manual_requested_at),
      metadataArtistId: row.metadata_artist_id,
      metadataReleaseGroupId: row.metadata_release_group_id,
      metadataReleaseId: row.metadata_release_id,
      nextSearchAfter: now.toISOString(),
      releaseDate,
      requestStatus: 'ready',
      researchAttemptCount,
      searchAttemptCount: 0,
      searchMode,
      wantedStatus: row.wanted_status,
    };
  }

  const continuation = priorEvidence.searchContinuation;
  const continuationDeadline = continuation?.state === 'pending'
    && continuation?.claimMarker === priorEvidence.lastDispatchAttemptedAt
    && continuation?.searchAttemptCount === searchAttemptCount
    ? toIsoStringOrNull(continuation.nextSearchAfter) : null;
  const automaticState = resolveAutomaticState({
    cooldownDeadline: continuationDeadline ? new Date(continuationDeadline) : cooldownDeadline,
    now,
    releaseDateDeadline,
  });

  return {
    blockedReason: automaticState.blockedReason,
    evidence: {
      ...priorEvidence,
      ...requestSourceEvidence,
      automaticCooldownMs,
      cooldownDeadline: cooldownDeadline?.toISOString() ?? null,
      releaseDateGate: releaseDateDeadline?.toISOString() ?? null,
      strategy: automaticState.strategy,
      wantedStrategy: row.wanted_strategy ?? null,
    },
    lastSearchAt: toIsoStringOrNull(row.last_search_at),
    manualRequestedAt: toIsoStringOrNull(row.manual_requested_at),
    metadataArtistId: row.metadata_artist_id,
    metadataReleaseGroupId: row.metadata_release_group_id,
    metadataReleaseId: row.metadata_release_id,
    nextSearchAfter: automaticState.nextSearchAfter,
    releaseDate,
    requestStatus: automaticState.requestStatus,
    researchAttemptCount,
    searchAttemptCount,
    searchMode,
    wantedStatus: row.wanted_status,
  };
}

export function createLibraryDiscoveryRequestService({
  automaticCooldownMs = defaultAutomaticCooldownMs,
  getNow = () => new Date(),
  getPoolFn = getPool,
  libraryDiscoveryRequestStore = createLibraryDiscoveryRequestStore(),
} = {}) {
  async function loadDiscoveryRequests() {
    const pool = getPoolFn();
    const now = getNow();
    const result = await pool.query(
      `
        WITH current_discovery AS (
          SELECT
            metadata_release_id,
            search_mode,
            blocked_reason,
            evidence,
            last_search_at,
            manual_requested_at,
            search_attempt_count,
            research_attempt_count
          FROM library_discovery_requests
        ),
        monitored_sources AS (
          SELECT
            1 AS source_priority,
            library_wanted_releases.metadata_artist_id,
            library_wanted_releases.metadata_release_group_id,
            library_wanted_releases.metadata_release_id,
            library_wanted_releases.release_date::text,
            library_wanted_releases.wanted_status,
            library_wanted_releases.evidence->>'strategy' AS wanted_strategy,
            NULL::uuid AS source_media_request_id,
            NULL::text AS source_request_kind,
            library_wanted_releases.evidence->'operatorTrackScope' AS source_track_scope,
            library_wanted_releases.evidence?'operatorTrackScope' AS has_source_track_scope,
            ${isForPickedSongs('library_wanted_releases.evidence')} AS is_for_picked_songs,
            NULL::uuid AS source_requested_by_user_id,
            library_wanted_releases.app_user_id AS source_requested_for_user_id,
            NULL::timestamptz AS source_requested_at,
            current_discovery.search_mode,
            current_discovery.blocked_reason,
            current_discovery.evidence AS prior_evidence,
            current_discovery.last_search_at,
            current_discovery.manual_requested_at,
            current_discovery.search_attempt_count,
            current_discovery.research_attempt_count
          FROM library_wanted_releases
          LEFT JOIN current_discovery
            ON current_discovery.metadata_release_id = library_wanted_releases.metadata_release_id
        ),
        request_sources AS (
          SELECT
            0 AS source_priority,
            release_groups.metadata_artist_id,
            COALESCE(media_requests.matched_metadata_release_group_id, metadata_releases.metadata_release_group_id) AS metadata_release_group_id,
            media_requests.matched_metadata_release_id AS metadata_release_id,
            metadata_releases.release_date,
            CASE
              WHEN COALESCE(library_release_reconciliations.reconciliation_status, 'missing') = 'partial' THEN 'partial'
              ELSE 'missing'
            END AS wanted_status,
            'media_request_intake' AS wanted_strategy,
            media_requests.id AS source_media_request_id,
            media_requests.request_kind AS source_request_kind,
            media_requests.evidence #> '{operatorArtistReconciliation,operatorTrackScope}' AS source_track_scope,
            COALESCE(media_requests.evidence->'operatorArtistReconciliation'?'operatorTrackScope',FALSE) AS has_source_track_scope,
            ${isForPickedSongs("(media_requests.evidence->'operatorArtistReconciliation')")} AS is_for_picked_songs,
            media_requests.requested_by_user_id AS source_requested_by_user_id,
            media_requests.requested_for_user_id AS source_requested_for_user_id,
            media_requests.created_at AS source_requested_at,
            current_discovery.search_mode,
            current_discovery.blocked_reason,
            current_discovery.evidence AS prior_evidence,
            current_discovery.last_search_at,
            current_discovery.manual_requested_at,
            current_discovery.search_attempt_count,
            current_discovery.research_attempt_count
          FROM media_requests
          JOIN metadata_releases
            ON metadata_releases.id = media_requests.matched_metadata_release_id
          JOIN metadata_release_groups AS release_groups
            ON release_groups.id = COALESCE(
              media_requests.matched_metadata_release_group_id,
              metadata_releases.metadata_release_group_id
            )
          LEFT JOIN library_release_reconciliations
            ON library_release_reconciliations.metadata_release_id = media_requests.matched_metadata_release_id
          LEFT JOIN current_discovery
            ON current_discovery.metadata_release_id = media_requests.matched_metadata_release_id
          WHERE media_requests.request_state = 'needs_fetch'
            AND media_requests.matched_metadata_release_id IS NOT NULL
            AND COALESCE(library_release_reconciliations.reconciliation_status, 'missing') <> 'complete'
            AND COALESCE(library_release_reconciliations.reconciliation_status, 'missing') <> 'duplicate'
        ),
        deduped_sources AS (
          SELECT DISTINCT ON (source_rows.metadata_release_id)
            source_rows.metadata_artist_id,
            source_rows.metadata_release_group_id,
            source_rows.metadata_release_id,
            source_rows.release_date,
            source_rows.wanted_status,
            source_rows.wanted_strategy,
            source_rows.source_media_request_id,
            source_rows.source_request_kind,
            source_rows.source_track_scope,
            source_rows.has_source_track_scope,
            source_rows.source_requested_by_user_id,
            source_rows.source_requested_for_user_id,
            source_rows.source_requested_at,
            source_rows.search_mode,
            source_rows.blocked_reason,
            source_rows.prior_evidence,
            source_rows.last_search_at,
            source_rows.manual_requested_at,
            source_rows.search_attempt_count,
            source_rows.research_attempt_count
          FROM (
            SELECT * FROM request_sources
            UNION ALL
            SELECT * FROM monitored_sources
          ) AS source_rows
          ORDER BY
            source_rows.metadata_release_id ASC,
            -- A song that is already downloading finishes first; otherwise the whole album goes before songs from it.
            CASE WHEN NOT source_rows.is_for_picked_songs THEN 1
              WHEN ${isSongDownloading('source_rows.source_track_scope')} THEN 0 ELSE 2 END ASC,
            source_rows.source_priority ASC,
            source_rows.source_requested_for_user_id ASC NULLS LAST,
            source_rows.release_date ASC NULLS LAST
        )
        SELECT
          deduped_sources.metadata_artist_id,
          deduped_sources.metadata_release_group_id,
          deduped_sources.metadata_release_id,
          deduped_sources.release_date,
          deduped_sources.wanted_status,
          deduped_sources.wanted_strategy,
          deduped_sources.source_media_request_id,
          deduped_sources.source_request_kind,
          deduped_sources.source_track_scope,
          deduped_sources.has_source_track_scope,
          deduped_sources.source_requested_by_user_id,
          deduped_sources.source_requested_for_user_id,
          deduped_sources.source_requested_at,
          deduped_sources.search_mode,
          deduped_sources.blocked_reason,
          deduped_sources.prior_evidence,
          deduped_sources.last_search_at,
          deduped_sources.manual_requested_at,
          deduped_sources.search_attempt_count,
          deduped_sources.research_attempt_count
        FROM deduped_sources
        ORDER BY deduped_sources.release_date NULLS LAST, deduped_sources.metadata_release_id ASC
      `,
    );

    return result.rows.map((row) => mapDiscoveryRow(row, {
      automaticCooldownMs,
      now,
    }));
  }

  async function reconcileDiscoveryRequests() {
    const discoveryRequests = await loadDiscoveryRequests();
    await libraryDiscoveryRequestStore.replaceLibraryDiscoveryRequests({ discoveryRequests });
  }

  return {
    reconcileDiscoveryRequests,
  };
}
