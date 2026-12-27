/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * Licensed under GPL-3.0-or-later. See LICENSE.
 */
import { getPool } from '../database.js';

const albumFilters = {
  musicbrainz_release: 'albums.id = (SELECT metadata_release_group_id FROM metadata_releases WHERE musicbrainz_release_id = $1::uuid)',
  musicbrainz_release_group: 'albums.musicbrainz_release_group_id = $1::uuid',
};

/** The covers that library scans saved from audio files and music folders. */
export function createArtworkSavedCoverStore({ getPoolFn = getPool } = {}) {
  /**
   * The saved cover that most of an album's songs share. A tie goes to the picture inside the files. An edition's own
   * songs come first, then the songs of the album's other editions.
   */
  async function findSavedAlbumCover({ ownerId, ownerType }) {
    const albumFilter = albumFilters[ownerType];
    if (!albumFilter) return null;

    const result = await getPoolFn().query(`
      SELECT covers.artwork_asset_id, MIN(covers.source_provider) AS source_provider
      FROM metadata_release_groups albums
      JOIN metadata_releases editions ON editions.metadata_release_group_id = albums.id
      JOIN library_file_matches matches ON matches.metadata_release_id = editions.id AND matches.match_status = 'matched'
      JOIN library_files files ON files.id = matches.library_file_id AND files.deleted_at IS NULL AND files.file_state = 'observed'
      JOIN artwork_assignments covers ON covers.owner_type = 'library_file' AND covers.owner_id = files.id
        AND covers.artwork_role = 'front_cover'
      WHERE ${albumFilter}
      GROUP BY covers.artwork_asset_id
      ORDER BY COUNT(*) FILTER (WHERE editions.musicbrainz_release_id = $1::uuid) DESC, COUNT(*) DESC,
        MIN(covers.priority), MIN(covers.created_at), covers.artwork_asset_id
      LIMIT 1`, [ownerId]);
    const cover = result.rows[0];
    return cover ? { artworkAssetId: cover.artwork_asset_id, sourceProvider: cover.source_provider } : null;
  }

  /** One recognised song with a picture inside for each edition whose songs have no saved cover at all. */
  async function listSongsOfAlbumsWithoutCover({ libraryRootId }) {
    const result = await getPoolFn().query(`
      SELECT DISTINCT ON (matches.metadata_release_id) files.id, files.canonical_path
      FROM library_files files
      JOIN library_file_matches matches ON matches.library_file_id = files.id AND matches.match_status = 'matched'
      WHERE files.library_root_id = $1 AND files.deleted_at IS NULL AND files.file_state = 'observed'
        AND matches.metadata_release_id IS NOT NULL
        AND (
          SELECT snapshots.embedded_artwork_count FROM file_tag_snapshots snapshots
          WHERE snapshots.library_file_id = files.id ORDER BY snapshots.extracted_at DESC LIMIT 1
        ) > 0
        AND NOT EXISTS (
          SELECT 1 FROM library_file_matches songs
          JOIN library_files present ON present.id = songs.library_file_id AND present.deleted_at IS NULL
            AND present.file_state = 'observed'
          JOIN artwork_assignments covers ON covers.owner_type = 'library_file' AND covers.owner_id = present.id
            AND covers.artwork_role = 'front_cover'
          WHERE songs.metadata_release_id = matches.metadata_release_id AND songs.match_status = 'matched'
        )
      ORDER BY matches.metadata_release_id, files.relative_path`, [libraryRootId]);
    return result.rows.map((row) => ({ canonicalPath: row.canonical_path, id: row.id }));
  }

  return { findSavedAlbumCover, listSongsOfAlbumsWithoutCover };
}
