/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import { createApiError } from '../auth.js';
import {
  findMetadataReleaseByReference,
  listMetadataReleasesByReleaseGroupReference,
} from '../metadata/metadata-repository.js';
import { selectMaterializationReleaseCandidate } from '../metadata/metadata-release-materialization-service.js';
import { createMetadataSearchService } from '../metadata/metadata-search-service.js';

const editionPageLimit = 25;
const uuidPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu;

function normalizeId(value) {
  const id = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return uuidPattern.test(id) ? id : null;
}

function normalizeText(value) {
  return String(value ?? '').normalize('NFC').trim().toLowerCase().replace(/\s+/gu, ' ');
}

function mapReleaseRow(row) {
  return {
    metadataReleaseId: row.id,
    metadataReleaseGroupId: row.metadata_release_group_id,
    musicbrainzReleaseId: row.musicbrainz_release_id ?? null,
  };
}

function mapPreferenceFields(row) {
  return { country: row.country, musicbrainzReleaseId: row.musicbrainz_release_id, releaseDate: row.release_date, row,
    status: row.status, title: row.title };
}

function selectLocalEdition(rows) {
  return rows.find((row) => row.is_canonical === true)
    ?? selectMaterializationReleaseCandidate(rows.map(mapPreferenceFields))?.row
    ?? rows[0]
    ?? null;
}

function toRequestError(error) {
  if (error?.code === 'musicbrainz_not_found' || error?.code === 'media_request_release_not_found') return releaseNotFound(error);
  const unavailable = createApiError(503, 'media_request_metadata_unavailable',
    'Album details could not be loaded right now. Nothing was saved. Please try again in a moment.');
  unavailable.cause = error;
  return unavailable;
}

function releaseNotFound(cause = null) {
  const error = createApiError(404, 'media_request_release_not_found',
    'This album could not be found on MusicBrainz. Nothing was saved.');
  if (cause) error.cause = cause;
  return error;
}

/**
 * Turns what a person asked for into one exact edition in the local catalog.
 * MusicBrainz may be contacted, so call this before opening a transaction.
 */
export function createLibraryMediaRequestReleaseResolverService({
  findRelease = findMetadataReleaseByReference,
  getReleaseGroupReleases = null,
  importReleaseById = null,
  listReleaseGroupReleases = listMetadataReleasesByReleaseGroupReference,
  metadataSearchService = createMetadataSearchService(),
} = {}) {
  let lastImport = Promise.resolve();

  // Requests import one at a time and look again first. Parallel imports of one
  // artist collide in the catalog, and MusicBrainz accepts about one call a second.
  function importEdition({ actorUserId, releaseId, requestMetadata }) {
    const importInTurn = lastImport.then(async () => {
      const known = await findRelease(releaseId);
      if (known) return mapReleaseRow(known);
      if (typeof importReleaseById !== 'function') throw new Error('MusicBrainz release import is not configured');
      return mapReleaseRow((await importReleaseById({ actorUserId, releaseId, requestMetadata })).release);
    });
    lastImport = importInTurn.catch(() => {});
    return importInTurn;
  }

  async function resolveByReleaseId({ actorUserId, releaseId, requestMetadata }) {
    const known = await findRelease(releaseId);
    if (known) return mapReleaseRow(known);
    try {
      return await importEdition({ actorUserId, releaseId, requestMetadata });
    } catch (error) {
      throw toRequestError(error);
    }
  }

  async function resolveByAlbumId({ actorUserId, releaseGroupId, requestMetadata }) {
    const local = selectLocalEdition(await listReleaseGroupReleases(releaseGroupId));
    if (local && (local.is_canonical === true || local.status === 'Official')) return mapReleaseRow(local);
    try {
      if (typeof getReleaseGroupReleases !== 'function') throw new Error('MusicBrainz edition lookup is not configured');
      const page = await getReleaseGroupReleases({ releaseGroupId, limit: editionPageLimit, offset: 0 });
      const edition = selectMaterializationReleaseCandidate(page.results ?? []);
      if (!edition) throw releaseNotFound();
      return await resolveByReleaseId({ actorUserId, releaseId: edition.musicbrainzReleaseId, requestMetadata });
    } catch (error) {
      if (local) return mapReleaseRow(local);
      throw error?.code === 'media_request_metadata_unavailable' ? error : toRequestError(error);
    }
  }

  async function resolveByText({ artistName, releaseTitle }) {
    if (!releaseTitle) return null;
    const { results } = await metadataSearchService.searchReleasesByArtistAndTitle({ artistName, limit: editionPageLimit, releaseTitle });
    const artist = normalizeText(artistName);
    const title = normalizeText(releaseTitle);
    const byArtist = results.filter((result) => normalizeText(result.artistName) === artist);
    const byTitle = byArtist.filter((result) => normalizeText(result.title) === title);
    const matches = byTitle.length > 0 ? byTitle : byArtist.filter((result) => normalizeText(result.releaseGroupTitle) === title);
    const match = selectMaterializationReleaseCandidate(matches.map((result) => ({ ...result,
      musicbrainzReleaseId: result.source?.musicbrainzReleaseId, result })))?.result ?? matches[0];
    return match ? { metadataReleaseId: match.id, metadataReleaseGroupId: match.releaseGroupId,
      musicbrainzReleaseId: match.source?.musicbrainzReleaseId ?? null } : null;
  }

  async function resolveRelease({ actorUserId = null, artistName, musicbrainzReleaseId = null, releaseGroupId = null,
    releaseTitle = null, requestMetadata = null }) {
    const releaseId = normalizeId(musicbrainzReleaseId);
    const albumId = normalizeId(releaseGroupId);
    let release;
    let strategy;
    if (releaseId) {
      release = await resolveByReleaseId({ actorUserId, releaseId, requestMetadata });
      strategy = 'musicbrainz_release_id';
    } else if (albumId) {
      release = await resolveByAlbumId({ actorUserId, releaseGroupId: albumId, requestMetadata });
      strategy = 'musicbrainz_release_group_id';
    } else {
      release = await resolveByText({ artistName, releaseTitle });
      strategy = release ? 'exact_artist_title' : 'none';
    }
    return {
      release,
      evidence: {
        localReleaseMatchStrategy: strategy,
        ...(releaseId ? { requestedMusicbrainzReleaseId: releaseId } : {}),
        ...(albumId ? { requestedReleaseGroupId: albumId } : {}),
      },
    };
  }

  return { resolveRelease };
}
