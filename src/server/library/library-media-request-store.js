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
import { normalizeMetadataReleaseDateForDateColumn } from '../metadata/metadata-release-date-normalization.js';
import { isAlbumRequest } from './library-media-request-overlap-store.js';

function mapMediaRequestRow(row) {
  if (!row) {
    return null;
  }

  const matchedReleaseId = row.matched_metadata_release_id ?? null;
  const matchedReleaseGroupId = row.matched_metadata_release_group_id ?? row.matched_release_group_id ?? null;

  return {
    id: row.id,
    requestKind: row.request_kind,
    requestState: row.request_state,
    artistName: row.artist_name ?? null,
    releaseTitle: row.release_title ?? null,
    trackTitle: row.track_title ?? null,
    sourceProvider: row.source_provider ?? null,
    sourceUrl: row.source_url ?? null,
    normalizedQuery: row.normalized_query,
    notes: row.notes ?? null,
    evidence: row.evidence ?? {},
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    musicbrainzReleaseId: row.musicbrainz_release_id ?? null,
    linkedRequestId: row.linked_request_id ?? null,
    expectedReleaseDate: row.expected_release_date ?? null,
    fanOutParentId: row.fan_out_parent_id ?? null,
    fanOutChildCount: Number.parseInt(String(row.fan_out_child_count ?? 0), 10) || 0,
    requestedByUser: {
      id: row.requested_by_user_id,
      role: row.requested_by_role ?? null,
      username: row.requested_by_username ?? null,
    },
    requestedForUser: {
      id: row.requested_for_user_id,
      role: row.requested_for_role ?? null,
      username: row.requested_for_username ?? null,
    },
    existingMatch: matchedReleaseId || matchedReleaseGroupId
      ? {
          artistName: row.matched_artist_name ?? null,
          musicbrainzReleaseId: row.matched_musicbrainz_release_id ?? null,
          releaseGroupId: matchedReleaseGroupId,
          releaseGroupTitle: row.matched_release_group_title ?? null,
          releaseId: matchedReleaseId,
          releaseTitle: row.matched_release_title ?? null,
        }
      : null,
  };
}

function mapSummaryCounts(row) {
  return {
    alreadyExists: Number.parseInt(String(row.already_exists_count ?? 0), 10) || 0,
    needsFetch: Number.parseInt(String(row.needs_fetch_count ?? 0), 10) || 0,
    needsReview: Number.parseInt(String(row.needs_review_count ?? 0), 10) || 0,
    totalRequests: Number.parseInt(String(row.total_request_count ?? 0), 10) || 0,
  };
}

const ALLOWED_REQUEST_STATES = new Set(['already_exists', 'cancelled', 'failed', 'needs_fetch', 'needs_review']);
const ALLOWED_REQUEST_KINDS = new Set(['release', 'track', 'external_url']);
const DEFAULT_PAGE_LIMIT = 100;
const MAX_PAGE_LIMIT = 500;
const DEFAULT_EVENT_PAGE_LIMIT = 50;
const MAX_EVENT_PAGE_LIMIT = 100;

function encodeRequestCursor({ createdAt, id }) {
  return Buffer.from(JSON.stringify({ c: createdAt, i: id })).toString('base64url');
}

function decodeRequestCursor(cursor) {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (!parsed.c || !parsed.i) return null;
    return { createdAt: parsed.c, id: parsed.i };
  } catch {
    return null;
  }
}

function buildListFilter({
  requestedForUserId = null,
  requestState = null,
  requestKind = null,
  search = null,
} = {}) {
  const clauses = [];
  const params = [];
  let idx = 1;

  if (requestedForUserId) {
    clauses.push(`media_requests.requested_for_user_id = $${idx++}`);
    params.push(requestedForUserId);
  }

  if (ALLOWED_REQUEST_STATES.has(requestState)) {
    clauses.push(`media_requests.request_state = $${idx++}`);
    params.push(requestState);
  }

  if (ALLOWED_REQUEST_KINDS.has(requestKind)) {
    clauses.push(`media_requests.request_kind = $${idx++}`);
    params.push(requestKind);
  }

  if (search && search.trim().length > 0) {
    clauses.push(`(
      media_requests.artist_name ILIKE $${idx}
      OR media_requests.release_title ILIKE $${idx}
      OR media_requests.track_title ILIKE $${idx}
    )`);
    params.push(`%${search.trim()}%`);
  }

  return {
    params,
    sql: clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '',
  };
}

const baseSelect = `
  SELECT
    media_requests.id,
    media_requests.requested_by_user_id,
    media_requests.requested_for_user_id,
    media_requests.request_kind,
    media_requests.request_state,
    media_requests.artist_name,
    media_requests.release_title,
    media_requests.track_title,
    media_requests.source_url,
    media_requests.source_provider,
    media_requests.normalized_query,
    media_requests.matched_metadata_release_group_id,
    media_requests.matched_metadata_release_id,
    media_requests.notes,
    media_requests.evidence,
    media_requests.created_at,
    media_requests.updated_at,
    media_requests.musicbrainz_release_id,
    media_requests.linked_request_id,
    media_requests.expected_release_date,
    media_requests.fan_out_parent_id,
    media_requests.fan_out_child_count,
    request_users.username AS requested_by_username,
    request_users.role AS requested_by_role,
    target_users.username AS requested_for_username,
    target_users.role AS requested_for_role,
    matched_release_groups.id AS matched_release_group_id,
    matched_release_groups.title AS matched_release_group_title,
    matched_release_groups.musicbrainz_release_group_id AS matched_musicbrainz_release_group_id,
    matched_releases.title AS matched_release_title,
    matched_releases.musicbrainz_release_id AS matched_musicbrainz_release_id,
    matched_artists.name AS matched_artist_name
  FROM media_requests
  JOIN app_users AS request_users
    ON request_users.id = media_requests.requested_by_user_id
  JOIN app_users AS target_users
    ON target_users.id = media_requests.requested_for_user_id
  LEFT JOIN metadata_releases AS matched_releases
    ON matched_releases.id = media_requests.matched_metadata_release_id
  LEFT JOIN metadata_release_groups AS matched_release_groups
    ON matched_release_groups.id = COALESCE(
      media_requests.matched_metadata_release_group_id,
      matched_releases.metadata_release_group_id
    )
  LEFT JOIN metadata_artists AS matched_artists
    ON matched_artists.id = matched_release_groups.metadata_artist_id
`;

export function createLibraryMediaRequestStore({
  getPoolFn = getPool,
} = {}) {
  async function getMediaRequestById({ mediaRequestId, queryable = null }) {
    const queryTarget = queryable ?? getPoolFn();
    const result = await queryTarget.query(
      `
        ${baseSelect}
        WHERE media_requests.id = $1
        LIMIT 1
      `,
      [mediaRequestId],
    );

    return mapMediaRequestRow(result.rows[0]);
  }

  async function createMediaRequest({
    artistName,
    evidence,
    expectedReleaseDate = null,
    linkedRequestId = null,
    matchedMetadataReleaseGroupId,
    matchedMetadataReleaseId,
    musicbrainzReleaseId = null,
    normalizedQuery,
    notes,
    releaseTitle,
    requestKind,
    requestState,
    requestedByUserId,
    requestedForUserId,
    sourceProvider,
    sourceUrl,
    trackTitle,
    queryable = null,
    fanOutParentId = null,
    fanOutChildCount = 0,
  }) {
    const queryTarget = queryable ?? getPoolFn();
    const result = await queryTarget.query(
      `
        INSERT INTO media_requests (
          requested_by_user_id,
          requested_for_user_id,
          request_kind,
          request_state,
          artist_name,
          release_title,
          track_title,
          source_url,
          source_provider,
          normalized_query,
          matched_metadata_release_group_id,
          matched_metadata_release_id,
          notes,
          evidence,
          musicbrainz_release_id,
          linked_request_id,
          expected_release_date,
          fan_out_parent_id,
          fan_out_child_count,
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
          $15,
          $16,
          $17,
          $18,
          $19,
          NOW()
        )
        RETURNING id
      `,
      [
        requestedByUserId,
        requestedForUserId,
        requestKind,
        requestState,
        artistName,
        releaseTitle,
        trackTitle,
        sourceUrl,
        sourceProvider,
        normalizedQuery,
        matchedMetadataReleaseGroupId,
        matchedMetadataReleaseId,
        notes,
        JSON.stringify(evidence ?? {}),
        musicbrainzReleaseId,
        linkedRequestId,
        normalizeMetadataReleaseDateForDateColumn(expectedReleaseDate),
        fanOutParentId,
        fanOutChildCount,
      ],
    );

    const mediaRequestId = result.rows[0]?.id ?? null;
    return getMediaRequestById({ mediaRequestId, queryable: queryTarget });
  }

  async function listMediaRequests({
    requestedForUserId = null,
    requestState = null,
    requestKind = null,
    search = null,
    limit = DEFAULT_PAGE_LIMIT,
    offset = null,
    cursor = null,
  } = {}) {
    const pool = getPoolFn();
    const filter = buildListFilter({ requestedForUserId, requestState, requestKind, search });
    const safeLimit = Math.max(1, Math.min(Number(limit) || DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT));

    const decoded = cursor ? decodeRequestCursor(cursor) : null;

    if (decoded) {
      const fetchLimit = safeLimit + 1;
      const cursorParams = [...filter.params, decoded.createdAt, decoded.id, fetchLimit];
      const result = await pool.query(
        `
          ${baseSelect}
          ${filter.sql}
          ${filter.sql ? 'AND' : 'WHERE'} (media_requests.created_at, media_requests.id) < ($${filter.params.length + 1}, $${filter.params.length + 2})
          ORDER BY media_requests.created_at DESC, media_requests.id DESC
          LIMIT $${filter.params.length + 3}
        `,
        cursorParams,
      );

      const hasMore = result.rows.length > safeLimit;
      const rows = hasMore ? result.rows.slice(0, safeLimit) : result.rows;
      const lastRow = rows.length > 0 ? rows[rows.length - 1] : null;

      return {
        mediaRequests: rows.map(mapMediaRequestRow),
        hasMore,
        nextCursor: hasMore && lastRow
          ? encodeRequestCursor({ createdAt: lastRow.created_at, id: lastRow.id })
          : null,
      };
    }

    const safeOffset = Math.max(0, Number(offset) || 0);
    const result = await pool.query(
      `
        ${baseSelect}
        ${filter.sql}
        ORDER BY media_requests.created_at DESC, media_requests.id DESC
        LIMIT $${filter.params.length + 1}
        OFFSET $${filter.params.length + 2}
      `,
      [...filter.params, safeLimit, safeOffset],
    );

    return {
      mediaRequests: result.rows.map(mapMediaRequestRow),
    };
  }

  /** One person's newest live request for each album, if they have one. */
  async function listLatestAlbumRequests({ releaseGroupMbids, requestedForUserId }) {
    const result = await getPoolFn().query(
      `
        ${baseSelect}
        WHERE media_requests.id IN (
          SELECT DISTINCT ON (media_requests.matched_metadata_release_group_id) media_requests.id
          FROM media_requests
          JOIN metadata_release_groups ON metadata_release_groups.id = media_requests.matched_metadata_release_group_id
          LEFT JOIN metadata_releases ON metadata_releases.id = media_requests.matched_metadata_release_id
          WHERE metadata_release_groups.musicbrainz_release_group_id = ANY($1::uuid[])
            AND media_requests.requested_for_user_id = $2
            AND ${isAlbumRequest}
          ORDER BY media_requests.matched_metadata_release_group_id, media_requests.created_at DESC, media_requests.id DESC
        )
      `,
      [releaseGroupMbids, requestedForUserId],
    );
    return result.rows.map((row) => ({ releaseGroupMbid: row.matched_musicbrainz_release_group_id, request: mapMediaRequestRow(row) }));
  }

  async function countMediaRequests({
    requestedForUserId = null,
    requestState = null,
    requestKind = null,
    search = null,
  } = {}) {
    const pool = getPoolFn();
    const filter = buildListFilter({ requestedForUserId, requestState, requestKind, search });
    const result = await pool.query(
      `
        SELECT COUNT(*)::integer AS total
        FROM media_requests
        ${filter.sql}
      `,
      filter.params,
    );

    return result.rows[0]?.total ?? 0;
  }

  async function getMediaRequestCounts({ requestedForUserId = null } = {}) {
    const pool = getPoolFn();
    const filter = buildListFilter({ requestedForUserId });
    const result = await pool.query(
      `
        SELECT
          COUNT(*) FILTER (WHERE media_requests.request_state = 'already_exists')::integer AS already_exists_count,
          COUNT(*) FILTER (WHERE media_requests.request_state = 'needs_fetch')::integer AS needs_fetch_count,
          COUNT(*) FILTER (WHERE media_requests.request_state = 'needs_review')::integer AS needs_review_count,
          COUNT(*)::integer AS total_request_count
        FROM media_requests
        ${filter.sql}
      `,
      filter.params,
    );

    return mapSummaryCounts(result.rows[0] ?? {});
  }

  async function mergeMediaRequestEvidence({ evidencePatch, mediaRequestId, queryable = null }) {
    const pool = queryable ?? getPoolFn();
    await pool.query(
      `
        UPDATE media_requests
        SET evidence = COALESCE(evidence, '{}'::jsonb) || $2::jsonb,
            updated_at = NOW()
        WHERE id = $1
      `,
      [mediaRequestId, JSON.stringify(evidencePatch ?? {})],
    );
  }

  async function findActiveDuplicateRequest({
    musicbrainzReleaseId = null,
    artistName = null,
    releaseTitle = null,
    excludeRequestedForUserId = null,
    requestedForUserId = null,
    songPick = null,
    queryable = null,
  }) {
    const pool = queryable ?? getPoolFn();
    // A person's request for one song only answers a pick of that same song. Album requests have no
    // song, so the comparison can be unknown; IS NOT TRUE keeps them.
    const songParams = songPick ? [songPick.userId, JSON.stringify(songPick.scope ?? null)] : [];
    const songFilter = firstParameter => songPick ? `AND (media_requests.requested_for_user_id = $${firstParameter}::uuid
              AND media_requests.evidence #>> '{operatorArtistReconciliation,operatorTrackScope,mode}' = 'tracks'
              AND media_requests.evidence #> '{operatorArtistReconciliation,operatorTrackScope}' IS DISTINCT FROM $${firstParameter + 1}::jsonb) IS NOT TRUE` : '';

    if (musicbrainzReleaseId) {
      const result = await pool.query(
        `
          ${baseSelect}
          WHERE media_requests.musicbrainz_release_id = $1
            AND media_requests.request_state NOT IN ('cancelled', 'failed')
            AND ($2::uuid IS NULL OR media_requests.requested_for_user_id != $2)
            ${requestedForUserId != null ? 'AND media_requests.requested_for_user_id = $3::uuid' : ''}
            ${songFilter(requestedForUserId != null ? 4 : 3)}
          ORDER BY media_requests.created_at ASC
          LIMIT 1
        `,
        [musicbrainzReleaseId, excludeRequestedForUserId ?? null, ...(requestedForUserId != null ? [requestedForUserId] : []), ...songParams],
      );

      if (result.rows.length > 0) {
        return mapMediaRequestRow(result.rows[0]);
      }
    }

    if (artistName && releaseTitle) {
      const result = await pool.query(
        `
          ${baseSelect}
          WHERE media_requests.musicbrainz_release_id IS NULL
            AND lower(trim(media_requests.artist_name)) = lower(trim($1))
            AND lower(trim(media_requests.release_title)) = lower(trim($2))
            AND media_requests.request_state NOT IN ('cancelled', 'failed')
            AND ($3::uuid IS NULL OR media_requests.requested_for_user_id != $3)
            ${requestedForUserId != null ? 'AND media_requests.requested_for_user_id = $4::uuid' : ''}
            ${songFilter(requestedForUserId != null ? 5 : 4)}
          ORDER BY media_requests.created_at ASC
          LIMIT 1
        `,
        [artistName, releaseTitle, excludeRequestedForUserId ?? null, ...(requestedForUserId != null ? [requestedForUserId] : []), ...songParams],
      );

      if (result.rows.length > 0) {
        return mapMediaRequestRow(result.rows[0]);
      }
    }

    return null;
  }

  /** Requests for one song, made by picking it on an artist or album page, that have not finished. */
  async function listOpenSongRequests({ userId, metadataArtistId, queryable = null }) {
    const result = await (queryable ?? getPoolFn()).query(`SELECT media_requests.id,media_requests.request_state,
        metadata_releases.metadata_release_group_id,media_requests.evidence #> '{operatorArtistReconciliation,operatorTrackScope}' AS scope
      FROM media_requests
      JOIN metadata_releases ON metadata_releases.id = media_requests.matched_metadata_release_id
      JOIN metadata_release_groups ON metadata_release_groups.id = metadata_releases.metadata_release_group_id
      WHERE media_requests.requested_for_user_id = $1::uuid AND metadata_release_groups.metadata_artist_id = $2::uuid
        AND media_requests.request_state IN ('needs_fetch','needs_review')
        AND media_requests.evidence #>> '{operatorArtistReconciliation,operatorTrackScope,mode}' = 'tracks'
      ORDER BY media_requests.id${queryable ? ' FOR UPDATE OF media_requests' : ''}`, [userId, metadataArtistId]);
    return result.rows.map(row => ({ id: row.id, requestState: row.request_state, metadataReleaseGroupId: row.metadata_release_group_id, scope: row.scope }));
  }

  async function listActiveRequestsByMetadataReleaseIds({ metadataReleaseIds } = {}) {
    if (!Array.isArray(metadataReleaseIds) || metadataReleaseIds.length < 1) {
      return [];
    }

    const result = await getPoolFn().query(
      `
        ${baseSelect}
        WHERE media_requests.matched_metadata_release_id = ANY($1::uuid[])
          AND media_requests.request_state NOT IN ('cancelled', 'failed')
        ORDER BY media_requests.created_at ASC, media_requests.id ASC
      `,
      [metadataReleaseIds],
    );

    return result.rows.map(mapMediaRequestRow);
  }

  async function createFanOutChildRequests({ parentRequest, targetUserIds, linkedRequestId = null, queryable = null }) {
    if (!Array.isArray(targetUserIds) || targetUserIds.length === 0) {
      return [];
    }

    const pool = queryable ?? getPoolFn();
    const values = [];
    const params = [];
    let paramIdx = 1;

    for (const targetUserId of targetUserIds) {
      const offset = (paramIdx - 1) * 19;
      values.push(
        `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6}, $${offset + 7}, $${offset + 8}, $${offset + 9}, $${offset + 10}, $${offset + 11}, $${offset + 12}, $${offset + 13}, $${offset + 14}::jsonb, $${offset + 15}, $${offset + 16}, $${offset + 17}, $${offset + 18}, $${offset + 19}, NOW())`,
      );
      params.push(
        parentRequest.requestedByUser.id,
        targetUserId,
        parentRequest.requestKind,
        parentRequest.requestState,
        parentRequest.artistName,
        parentRequest.releaseTitle,
        parentRequest.trackTitle,
        parentRequest.sourceUrl,
        parentRequest.sourceProvider,
        parentRequest.normalizedQuery,
        parentRequest.existingMatch?.releaseGroupId ?? null,
        parentRequest.existingMatch?.releaseId ?? null,
        parentRequest.notes,
        JSON.stringify(parentRequest.evidence ?? {}),
        parentRequest.musicbrainzReleaseId,
        linkedRequestId ?? parentRequest.linkedRequestId,
        parentRequest.expectedReleaseDate,
        parentRequest.id,
        0,
      );
      paramIdx += 1;
    }

    const result = await pool.query(
      `
        INSERT INTO media_requests (
          requested_by_user_id,
          requested_for_user_id,
          request_kind,
          request_state,
          artist_name,
          release_title,
          track_title,
          source_url,
          source_provider,
          normalized_query,
          matched_metadata_release_group_id,
          matched_metadata_release_id,
          notes,
          evidence,
          musicbrainz_release_id,
          linked_request_id,
          expected_release_date,
          fan_out_parent_id,
          fan_out_child_count,
          updated_at
        )
        VALUES ${values.join(', ')}
        RETURNING id
      `,
      params,
    );

    const childIds = result.rows.map((row) => row.id);
    const children = [];
    for (const childId of childIds) {
      const child = await getMediaRequestById({ mediaRequestId: childId, queryable: pool });
      if (child) {
        children.push(child);
      }
    }

    return children;
  }

  async function updateFanOutChildCount({ mediaRequestId, childCount, queryable = null }) {
    const pool = queryable ?? getPoolFn();
    await pool.query(
      `
        UPDATE media_requests
        SET fan_out_child_count = $2,
            updated_at = NOW()
        WHERE id = $1
      `,
      [mediaRequestId, childCount],
    );
  }

  async function lockMediaRequest({ mediaRequestId, queryable }) {
    await queryable.query('SELECT id FROM media_requests WHERE id = $1 FOR UPDATE', [mediaRequestId]);
  }

  async function lockFanOutChildren({ parentMediaRequestId, queryable }) {
    const result = await queryable.query(`SELECT id, request_state AS "requestState" FROM media_requests
      WHERE fan_out_parent_id = $1 ORDER BY id FOR UPDATE`, [parentMediaRequestId]);
    return result.rows;
  }

  async function updateRequestedForUserId({ mediaRequestId, newRequestedForUserId, queryable = null }) {
    const pool = queryable ?? getPoolFn();
    const result = await pool.query(
      `
        UPDATE media_requests
        SET requested_for_user_id = $2,
            updated_at = NOW()
        WHERE id = $1
        RETURNING requested_for_user_id
      `,
      [mediaRequestId, newRequestedForUserId],
    );

    return result.rows.length > 0;
  }

  async function updateRequestState({ mediaRequestId, newState, queryable = null }) {
    const pool = queryable ?? getPoolFn();
    const result = await pool.query(
      `
        UPDATE media_requests
        SET request_state = $2,
            updated_at = NOW()
        WHERE id = $1
        RETURNING id, request_state
      `,
      [mediaRequestId, newState],
    );

    return result.rows.length > 0;
  }

  async function repairMediaRequest({
    evidencePatch,
    linkedRequestId,
    matchedMetadataReleaseGroupId,
    matchedMetadataReleaseId,
    mediaRequestId,
    musicbrainzReleaseId,
    queryable,
    requestState,
  }) {
    await queryable.query(
      `
        UPDATE media_requests
        SET request_state = $2,
            matched_metadata_release_group_id = $3,
            matched_metadata_release_id = $4,
            musicbrainz_release_id = $5,
            linked_request_id = $6,
            evidence = COALESCE(evidence, '{}'::jsonb) || $7::jsonb,
            updated_at = NOW()
        WHERE id = $1
      `,
      [mediaRequestId, requestState, matchedMetadataReleaseGroupId, matchedMetadataReleaseId, musicbrainzReleaseId,
        linkedRequestId, JSON.stringify(evidencePatch ?? {})],
    );
  }

  async function cancelFanOutChildren({ parentMediaRequestId, cancellableStates, queryable = null }) {
    const pool = queryable ?? getPoolFn();
    const stateParams = cancellableStates.map((_, i) => `$${i + 2}`).join(', ');
    const result = await pool.query(
      `
        UPDATE media_requests
        SET request_state = 'cancelled',
            updated_at = NOW()
        WHERE fan_out_parent_id = $1
          AND request_state IN (${stateParams})
        RETURNING id
      `,
      [parentMediaRequestId, ...cancellableStates],
    );
    return result.rows.map((row) => row.id);
  }

  async function insertMediaRequestEvent({
    mediaRequestId,
    eventType,
    previousRequestedForUserId = null,
    newRequestedForUserId = null,
    reason = null,
    actorUserId = null,
    details = null,
    queryable = null,
  }) {
    const queryTarget = queryable ?? getPoolFn();
    await queryTarget.query(
      `
        INSERT INTO media_request_events (
          media_request_id,
          event_type,
          previous_requested_for_user_id,
          new_requested_for_user_id,
          reason,
          actor_user_id,
          details,
          occurred_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW())
      `,
      [
        mediaRequestId,
        eventType,
        previousRequestedForUserId,
        newRequestedForUserId,
        reason,
        actorUserId,
        details ? JSON.stringify(details) : null,
      ],
    );
  }

  function encodeEventCursor({ occurredAt, id }) {
    return Buffer.from(JSON.stringify({ o: occurredAt, i: id })).toString('base64url');
  }

  function decodeEventCursor(cursor) {
    try {
      const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
      if (!parsed.o || !parsed.i) return null;
      return { occurredAt: parsed.o, id: parsed.i };
    } catch {
      return null;
    }
  }

  async function listMediaRequestEvents({ mediaRequestId, limit = DEFAULT_EVENT_PAGE_LIMIT, cursor = null } = {}) {
    const pool = getPoolFn();
    const safeLimit = Math.max(1, Math.min(Number(limit) || DEFAULT_EVENT_PAGE_LIMIT, MAX_EVENT_PAGE_LIMIT));
    const fetchLimit = safeLimit + 1;
    const decoded = cursor ? decodeEventCursor(cursor) : null;

    const columns = `
      media_request_events.id,
      media_request_events.event_type,
      media_request_events.previous_requested_for_user_id,
      media_request_events.new_requested_for_user_id,
      media_request_events.reason,
      media_request_events.actor_user_id,
      media_request_events.details,
      media_request_events.occurred_at,
      actor_users.username AS actor_username
    `;

    const params = [mediaRequestId];
    let cursorFilter = '';

    if (decoded) {
      cursorFilter = 'AND (media_request_events.occurred_at, media_request_events.id) < ($2, $3)';
      params.push(decoded.occurredAt, decoded.id);
    }

    const limitParamIdx = params.length + 1;
    params.push(fetchLimit);

    const result = await pool.query(
      `
        SELECT ${columns}
        FROM media_request_events
        LEFT JOIN app_users AS actor_users
          ON actor_users.id = media_request_events.actor_user_id
        WHERE media_request_events.media_request_id = $1
        ${cursorFilter}
        ORDER BY media_request_events.occurred_at DESC, media_request_events.id DESC
        LIMIT $${limitParamIdx}
      `,
      params,
    );

    const hasMore = result.rows.length > safeLimit;
    const rows = hasMore ? result.rows.slice(0, safeLimit) : result.rows;
    const lastRow = rows.length > 0 ? rows[rows.length - 1] : null;

    return {
      events: rows.map((row) => ({
        actorUserId: row.actor_user_id ?? null,
        actorUsername: row.actor_username ?? null,
        details: row.details ?? null,
        eventType: row.event_type,
        id: row.id,
        newRequestedForUserId: row.new_requested_for_user_id ?? null,
        occurredAt: row.occurred_at,
        previousRequestedForUserId: row.previous_requested_for_user_id ?? null,
        reason: row.reason ?? null,
      })),
      hasMore,
      nextCursor: hasMore && lastRow
        ? encodeEventCursor({ occurredAt: lastRow.occurred_at, id: lastRow.id })
        : null,
    };
  }

  return {
    cancelFanOutChildren,
    createFanOutChildRequests,
    countMediaRequests,
    createMediaRequest,
    findActiveDuplicateRequest,
    getMediaRequestById,
    getMediaRequestCounts,
    insertMediaRequestEvent,
    listActiveRequestsByMetadataReleaseIds,
    listMediaRequestEvents,
    listOpenSongRequests,
    listLatestAlbumRequests,
    listMediaRequests,
    lockFanOutChildren,
    lockMediaRequest,
    mergeMediaRequestEvidence,
    repairMediaRequest,
    updateFanOutChildCount,
    updateRequestedForUserId,
    updateRequestState,
  };
}
