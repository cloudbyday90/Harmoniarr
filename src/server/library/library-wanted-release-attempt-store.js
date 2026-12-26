/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */
import { isDownloadRunning, isNextSearchPlanned, isSearchRunning } from './library-discovery-attempt-sql.js';
import { isForPickedSongs } from './library-discovery-search-kind-sql.js';

const isPickedSongs = isForPickedSongs('wanted.evidence');
const wantsTheSame = `${isForPickedSongs('next.evidence')} = ${isPickedSongs}
  AND (NOT ${isPickedSongs} OR next.evidence->'operatorTrackScope' = wanted.evidence->'operatorTrackScope')`;
// An album still serves anybody who wants it or a song from it; picked songs only those who want one of them.
const isStillUseful = `EXISTS (SELECT 1 FROM next WHERE next.metadata_release_id = wanted.metadata_release_id
  AND (NOT ${isPickedSongs} OR EXISTS (SELECT 1 FROM library_discovery_request_wanted_release_links together
    JOIN library_wanted_releases picked ON picked.id = together.wanted_release_id
    WHERE together.discovery_request_id = search.id
      AND picked.evidence->'operatorTrackScope' = next.evidence->'operatorTrackScope')))`;

/**
 * Finds the people who no longer want what a running attempt was made for,
 * while it is still useful to somebody. A download may only be added for the
 * same people it was started for, so they leave once the attempt is over.
 */
export async function listPeopleLeavingLater({ appUserIds, metadataReleaseIds, evidence, queryable }) {
  const result = await queryable.query(`WITH next AS (
      SELECT * FROM UNNEST($1::uuid[], $2::uuid[], $3::jsonb[]) AS t(app_user_id, metadata_release_id, evidence))
    SELECT wanted.app_user_id, wanted.metadata_release_id
    FROM library_discovery_request_wanted_release_links links
    JOIN library_discovery_requests search ON search.id = links.discovery_request_id
    JOIN library_wanted_releases wanted ON wanted.id = links.wanted_release_id
    WHERE NOT EXISTS (SELECT 1 FROM next WHERE next.app_user_id = wanted.app_user_id
        AND next.metadata_release_id = wanted.metadata_release_id AND ${wantsTheSame})
      AND ${isStillUseful}
      AND (${isDownloadRunning('search.metadata_release_id')}
        OR ${isNextSearchPlanned('search.metadata_release_id')}
        OR ${isSearchRunning('search.evidence')})`, [appUserIds, metadataReleaseIds, evidence]);
  return result.rows.map(row => ({ appUserId: row.app_user_id, metadataReleaseId: row.metadata_release_id }));
}
