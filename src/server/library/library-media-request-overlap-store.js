/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

// Requests for selected tracks only never stand in for the whole album.
export const wantsFullAlbum = `COALESCE(media_requests.evidence #>> '{operatorArtistReconciliation,operatorTrackScope,mode}', 'release') = 'release'
  AND (media_requests.evidence #> '{operatorArtistReconciliation,operatorTrackScope}') IS DISTINCT FROM 'null'::jsonb`;

// Older requests were matched by similar text and can point at a different
// album than the one that was asked for. Their release ID exposes that, or
// their title when they have no ID. Another edition of the album is fine.
export const isAttachedToItsAlbum = `COALESCE(CASE WHEN media_requests.musicbrainz_release_id IS NULL
  THEN lower(trim(media_requests.release_title)) IN (lower(trim(metadata_releases.title)),
    (SELECT lower(trim(album.title)) FROM metadata_release_groups AS album WHERE album.id = metadata_releases.metadata_release_group_id))
  ELSE lower(media_requests.musicbrainz_release_id) = metadata_releases.musicbrainz_release_id::text
    OR EXISTS (SELECT 1 FROM metadata_releases AS asked WHERE asked.metadata_release_group_id = metadata_releases.metadata_release_group_id
      AND asked.musicbrainz_release_id::text = lower(media_requests.musicbrainz_release_id)) END, FALSE)`;

// A live request for an album as a whole. Any edition counts; chosen songs, or
// a request matched to another album, do not. Needs metadata_releases left joined.
export const isAlbumRequest = `media_requests.request_kind = 'release'
  AND media_requests.request_state NOT IN ('cancelled', 'failed')
  AND ${wantsFullAlbum}
  AND (metadata_releases.id IS NULL OR ${isAttachedToItsAlbum})`;

function normalizeText(value) {
  return String(value ?? '').trim().toLowerCase();
}

/**
 * Decides which edition everyone asking for one album shares. Every method runs
 * inside the caller's transaction; call lockAlbum before reading anything.
 */
export function createLibraryMediaRequestOverlapStore() {
  async function lockAlbum({ artistName, metadataReleaseGroupId, queryable, releaseTitle }) {
    const identity = metadataReleaseGroupId ?? JSON.stringify([normalizeText(artistName), normalizeText(releaseTitle)]);
    await queryable.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`harmoniarr.media-request-album:${identity}`]);
  }

  async function resolveEdition({ metadataReleaseGroupId, metadataReleaseId, queryable }) {
    const result = await queryable.query(`
      SELECT * FROM (
        SELECT 1 AS priority, 'library' AS reason, metadata_releases.id, metadata_releases.musicbrainz_release_id,
          NULL::uuid AS linked_request_id, library_release_reconciliations.created_at
        FROM library_release_reconciliations
        JOIN metadata_releases ON metadata_releases.id = library_release_reconciliations.metadata_release_id
        WHERE metadata_releases.metadata_release_group_id = $1
          AND library_release_reconciliations.reconciliation_status IN ('complete', 'duplicate')
        UNION ALL
        SELECT 2, 'active_request', metadata_releases.id, metadata_releases.musicbrainz_release_id, media_requests.id, media_requests.created_at
        FROM media_requests
        JOIN metadata_releases ON metadata_releases.id = media_requests.matched_metadata_release_id
        WHERE metadata_releases.metadata_release_group_id = $1
          AND media_requests.request_kind = 'release' AND media_requests.request_state = 'needs_fetch'
          AND ${wantsFullAlbum} AND ${isAttachedToItsAlbum}
        UNION ALL
        SELECT 3, 'wanted', metadata_releases.id, metadata_releases.musicbrainz_release_id, NULL::uuid, library_wanted_releases.created_at
        FROM library_wanted_releases
        JOIN metadata_releases ON metadata_releases.id = library_wanted_releases.metadata_release_id
        WHERE metadata_releases.metadata_release_group_id = $1
          AND COALESCE(library_wanted_releases.evidence #>> '{operatorTrackScope,mode}', 'release') = 'release'
        UNION ALL
        SELECT 4, 'requested', metadata_releases.id, metadata_releases.musicbrainz_release_id, NULL::uuid, metadata_releases.created_at
        FROM metadata_releases WHERE metadata_releases.id = $2
      ) AS editions
      ORDER BY priority, CASE WHEN priority = 2 THEN FALSE ELSE id = $2 END DESC, created_at, linked_request_id, id
      LIMIT 1
    `, [metadataReleaseGroupId, metadataReleaseId]);
    const edition = result.rows[0];
    if (!edition) throw new Error('The requested edition is no longer in the catalog');
    return {
      linkedRequestId: edition.linked_request_id,
      metadataReleaseId: edition.id,
      musicbrainzReleaseId: edition.musicbrainz_release_id,
      reason: edition.reason,
      requestState: edition.reason === 'library' ? 'already_exists' : 'needs_fetch',
    };
  }

  /** Current full-album requests for the same album, locked, at most one per person. */
  async function listOwnRequests({ artistName, metadataReleaseGroupId, musicbrainzReleaseIds, queryable, releaseTitle, targetUserIds }) {
    const result = await queryable.query(`
      SELECT media_requests.id, media_requests.requested_for_user_id, media_requests.request_state,
        ${isAttachedToItsAlbum} AS attached
      FROM media_requests
      LEFT JOIN metadata_releases ON metadata_releases.id = media_requests.matched_metadata_release_id
      WHERE media_requests.requested_for_user_id = ANY($1::uuid[])
        AND media_requests.request_kind = 'release'
        AND media_requests.request_state IN ('needs_fetch', 'needs_review', 'already_exists')
        AND ${wantsFullAlbum}
        AND (
          (${isAttachedToItsAlbum} AND metadata_releases.metadata_release_group_id = $2::uuid)
          OR (NOT ${isAttachedToItsAlbum} AND lower(media_requests.musicbrainz_release_id) = ANY($3::text[]))
          OR ((NOT ${isAttachedToItsAlbum} OR $2::uuid IS NULL) AND media_requests.musicbrainz_release_id IS NULL
            AND lower(trim(media_requests.artist_name)) = lower(trim($4))
            AND lower(trim(media_requests.release_title)) = lower(trim($5)))
        )
      ORDER BY attached DESC, media_requests.request_state = 'needs_fetch' DESC, media_requests.created_at, media_requests.id
      FOR UPDATE OF media_requests
    `, [targetUserIds, metadataReleaseGroupId, musicbrainzReleaseIds, artistName, releaseTitle]);
    const byUser = new Map();
    for (const row of result.rows) {
      const request = { attached: row.attached, id: row.id, requestState: row.request_state, requestedForUserId: row.requested_for_user_id };
      if (!byUser.has(request.requestedForUserId)) byUser.set(request.requestedForUserId, request);
    }
    return [...byUser.values()];
  }

  /** A person may rejoin a download they left; the finished row gives up its link. */
  async function releaseFinishedLinks({ linkedRequestId, queryable, targetUserIds }) {
    await queryable.query(`UPDATE media_requests SET linked_request_id = NULL
      WHERE linked_request_id = $1 AND requested_for_user_id = ANY($2::uuid[]) AND request_state IN ('cancelled', 'failed')`,
    [linkedRequestId, targetUserIds]);
  }

  /** One person can hold only one request linked to another, for example when asking for several tracks. */
  async function canLink({ linkedRequestId, queryable, targetUserIds }) {
    await releaseFinishedLinks({ linkedRequestId, queryable, targetUserIds });
    const result = await queryable.query(`SELECT 1 FROM media_requests
      WHERE linked_request_id = $1 AND requested_for_user_id = ANY($2::uuid[]) LIMIT 1`, [linkedRequestId, targetUserIds]);
    return result.rows.length === 0;
  }

  return { canLink, listOwnRequests, lockAlbum, releaseFinishedLinks, resolveEdition };
}
