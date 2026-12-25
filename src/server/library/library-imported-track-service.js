/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */

import { getPool } from '../database.js';
import { assignReleaseTracksToFiles, buildOrderedReleaseTracks } from './release-track-file-assignment.js';

/**
 * Reads back which song of which album each file in the library was imported
 * as. A file is reported when it changed, or while its match does not yet say
 * it belongs to that album, so albums imported earlier are put right too.
 */
export function createLibraryImportedTrackService({ getPoolFn = getPool } = {}) {
  async function loadUnsettledImports({ changedFileIds, libraryRootId }) {
    const result = await getPoolFn().query(
      `
        WITH imported AS (
          SELECT DISTINCT ON (library_files.id)
            library_files.id AS library_file_id,
            import_operations.import_candidate_id,
            import_operations.import_candidate_file_id
          FROM import_operations
          JOIN library_files ON library_files.canonical_path = import_operations.destination_path
          WHERE library_files.library_root_id = $1
            AND library_files.file_state = 'observed'
            AND library_files.deleted_at IS NULL
            AND import_operations.step_type = 'finalize'
            AND import_operations.status = 'applied'
          ORDER BY library_files.id, import_operations.finished_at DESC, import_operations.id DESC
        )
        SELECT imported.*, metadata_releases.id AS metadata_release_id
        FROM imported
        JOIN import_candidates ON import_candidates.id = imported.import_candidate_id
        JOIN metadata_releases ON metadata_releases.id::text = COALESCE(
          import_candidates.normalized_payload #>> '{discoveryScope,metadataReleaseId}',
          import_candidates.normalized_payload #>> '{requestOwnership,metadataReleaseId}',
          (
            SELECT library_discovery_requests.metadata_release_id::text
            FROM library_discovery_requests
            WHERE library_discovery_requests.evidence->>'lastSearchId' = import_candidates.source_search_id
            ORDER BY library_discovery_requests.updated_at DESC, library_discovery_requests.id DESC
            LIMIT 1
          )
        )
        LEFT JOIN library_file_matches ON library_file_matches.library_file_id = imported.library_file_id
        WHERE imported.library_file_id = ANY($2::uuid[])
          OR library_file_matches.match_status IS DISTINCT FROM 'matched'
          OR library_file_matches.metadata_release_id IS DISTINCT FROM metadata_releases.id
      `,
      [libraryRootId, changedFileIds],
    );
    return result.rows;
  }

  async function loadDownloadedFiles(importCandidateIds) {
    const result = await getPoolFn().query(
      `
        SELECT id, import_candidate_id, filename, extension, source_file_index AS "sourceFileIndex"
        FROM import_candidate_files
        WHERE import_candidate_id = ANY($1::uuid[])
      `,
      [importCandidateIds],
    );
    return Map.groupBy(result.rows, (row) => row.import_candidate_id);
  }

  async function loadReleaseTracks(metadataReleaseIds) {
    const result = await getPoolFn().query(
      `
        SELECT
          metadata_media.metadata_release_id,
          metadata_media.id AS metadata_medium_id,
          metadata_media.position AS medium_position,
          metadata_tracks.id,
          metadata_tracks.position,
          metadata_tracks.title
        FROM metadata_media
        JOIN metadata_tracks ON metadata_tracks.metadata_medium_id = metadata_media.id
        WHERE metadata_media.metadata_release_id = ANY($1::uuid[])
      `,
      [metadataReleaseIds],
    );
    return new Map([...Map.groupBy(result.rows, (row) => row.metadata_release_id)].map(([releaseId, trackRows]) => {
      const media = new Map(trackRows.map((row) => [row.metadata_medium_id,
        { id: row.metadata_medium_id, position: row.medium_position }]));
      return [releaseId, buildOrderedReleaseTracks({ mediaRows: [...media.values()], trackRows })];
    }));
  }

  async function resolveImportedTracks({ changedFileIds = [], libraryRootId }) {
    const imports = await loadUnsettledImports({ changedFileIds, libraryRootId });
    if (imports.length === 0) return new Map();

    const [filesByCandidate, tracksByRelease] = await Promise.all([
      loadDownloadedFiles([...new Set(imports.map((row) => row.import_candidate_id))]),
      loadReleaseTracks([...new Set(imports.map((row) => row.metadata_release_id))]),
    ]);
    const assignments = new Map();
    const importedTracks = new Map();
    for (const row of imports) {
      const importCandidateId = row.import_candidate_id;
      if (!assignments.has(importCandidateId)) {
        assignments.set(importCandidateId, assignReleaseTracksToFiles({
          files: filesByCandidate.get(importCandidateId),
          orderedTracks: tracksByRelease.get(row.metadata_release_id) ?? [],
        }));
      }
      const track = assignments.get(importCandidateId)?.get(row.import_candidate_file_id);
      if (track) {
        importedTracks.set(row.library_file_id, {
          importCandidateId, metadataReleaseId: row.metadata_release_id, metadataTrackId: track.trackId,
        });
      }
    }
    return importedTracks;
  }

  return { resolveImportedTracks };
}
