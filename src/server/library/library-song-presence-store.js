/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */
import { getPool } from '../database.js';

const recognisedFiles = `library_file_matches matches
  JOIN library_files files ON files.id = matches.library_file_id AND files.deleted_at IS NULL AND files.file_state = 'observed'
  JOIN metadata_tracks present ON present.id = matches.metadata_track_id
  JOIN metadata_media present_media ON present_media.id = present.metadata_medium_id
  JOIN metadata_releases present_release ON present_release.id = present_media.metadata_release_id`;

/** Which songs the shared library has, whoever asked for them, as of its latest scan. */
export function createLibrarySongPresenceStore({ getPoolFn = getPool } = {}) {
  /**
   * Another edition of the album counts when it holds the same recording. Within
   * one edition only the song itself counts, as an album can repeat a recording.
   */
  async function listSongsInLibrary({ metadataTrackIds, queryable = null }) {
    if (metadataTrackIds.length === 0) return [];
    const result = await (queryable ?? getPoolFn()).query(`
      SELECT asked.id FROM metadata_tracks asked
      JOIN metadata_media asked_media ON asked_media.id = asked.metadata_medium_id
      JOIN metadata_releases asked_release ON asked_release.id = asked_media.metadata_release_id
      WHERE asked.id = ANY($1::uuid[]) AND EXISTS (
        SELECT 1 FROM ${recognisedFiles}
        WHERE matches.match_status = 'matched' AND (present.id = asked.id
          OR (present.metadata_recording_id = asked.metadata_recording_id AND present_release.id <> asked_release.id
            AND present_release.metadata_release_group_id = asked_release.metadata_release_group_id)))
      ORDER BY asked.id`, [metadataTrackIds]);
    return result.rows.map(({ id }) => id);
  }

  /** The request form only knows a song by its title. */
  async function hasSongTitle({ metadataReleaseId, trackTitle, queryable = null }) {
    const result = await (queryable ?? getPoolFn()).query(`
      SELECT EXISTS (
        SELECT 1 FROM ${recognisedFiles}
        JOIN metadata_releases asked_release ON asked_release.metadata_release_group_id = present_release.metadata_release_group_id
        WHERE matches.match_status = 'matched' AND asked_release.id = $1::uuid AND lower(trim(present.title)) = lower(trim($2))
      ) AS present`, [metadataReleaseId, trackTitle]);
    return result.rows[0]?.present === true;
  }

  return { hasSongTitle, listSongsInLibrary };
}
