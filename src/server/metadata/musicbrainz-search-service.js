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

import { createMusicBrainzClient } from '../integrations/musicbrainz/musicbrainz-client.js';
import {
  normalizeSearchLimit,
  normalizeSearchText,
} from '../validators/metadata-search-validator.js';
import { buildAlbumSearchQuery, rankAlbumSearchResults } from './musicbrainz-album-search-policy.js';
import { observeMusicBrainzProviderCall } from './musicbrainz-provider-health.js';

const DEFAULT_ALBUM_LIMIT = 24;
// More than one page, so ranking can lift a well-known album MusicBrainz placed lower.
const ALBUM_CANDIDATE_LIMIT = 50;

function buildArtistCredit(artistCredit) {
  if (!Array.isArray(artistCredit)) {
    return null;
  }

  const text = artistCredit
    .map((credit) => `${credit.name ?? credit.artist?.name ?? ''}${credit.joinphrase ?? ''}`)
    .join('')
    .trim();

  return text || null;
}

function toScore(value) {
  const parsed = Number.parseInt(String(value ?? '0'), 10);
  return Number.isInteger(parsed) ? parsed : 0;
}

function normalizeArtistSearchResult(artist) {
  return {
    id: artist.id,
    sourceProvider: 'musicbrainz',
    musicbrainzArtistId: artist.id,
    name: artist.name,
    sortName: artist['sort-name'] ?? null,
    disambiguation: artist.disambiguation ?? null,
    country: artist.country ?? null,
    type: artist.type ?? null,
    score: toScore(artist.score),
    area: artist.area
      ? {
          id: artist.area.id,
          name: artist.area.name,
          sortName: artist.area['sort-name'] ?? null,
        }
      : null,
    lifeSpan: artist['life-span']
      ? {
          begin: artist['life-span'].begin ?? null,
          end: artist['life-span'].end ?? null,
          ended: artist['life-span'].ended ?? null,
        }
      : null,
  };
}

/** Named by its release group only: an album is not one particular edition. */
function normalizeAlbumSearchResult(releaseGroup) {
  const artist = releaseGroup['artist-credit']?.[0]?.artist;
  return {
    artist: artist ? { id: artist.id, name: artist.name, sortName: artist['sort-name'] ?? null } : null,
    artistCredit: buildArtistCredit(releaseGroup['artist-credit']),
    date: releaseGroup['first-release-date'] || null,
    editionCount: releaseGroup.count ?? 0,
    releaseGroup: {
      id: releaseGroup.id,
      primaryType: releaseGroup['primary-type'] ?? null,
      secondaryTypes: releaseGroup['secondary-types'] ?? [],
    },
    releaseGroupId: releaseGroup.id,
    sourceProvider: 'musicbrainz',
    title: releaseGroup.title,
  };
}

export function createMusicBrainzSearchService({
  musicBrainzClient = createMusicBrainzClient(),
  providerHealthRecorder = null,
} = {}) {
  async function checkProviderHealth() {
    await observeMusicBrainzProviderCall(
      providerHealthRecorder,
      () => musicBrainzClient.searchArtists({
        query: 'a',
        limit: 1,
        dismax: true,
      }),
    );

    return {
      provider: 'musicbrainz',
      status: 'healthy',
      message: 'MusicBrainz lookups are reachable.',
    };
  }

  async function searchArtists({ query, limit }) {
    const normalizedQuery = normalizeSearchText(query, 'query');
    const normalizedLimit = normalizeSearchLimit(limit);

    const payload = await observeMusicBrainzProviderCall(
      providerHealthRecorder,
      () => musicBrainzClient.searchArtists({
        query: normalizedQuery,
        limit: normalizedLimit,
        dismax: true,
      }),
    );

    return {
      query: normalizedQuery,
      limit: normalizedLimit,
      total: payload.count ?? 0,
      offset: payload.offset ?? 0,
      results: Array.isArray(payload.artists)
        ? payload.artists.map(normalizeArtistSearchResult)
        : [],
    };
  }

  async function searchAlbums({ query, limit }) {
    const normalizedQuery = normalizeSearchText(query, 'query');
    const normalizedLimit = normalizeSearchLimit(limit, DEFAULT_ALBUM_LIMIT);

    const payload = await observeMusicBrainzProviderCall(
      providerHealthRecorder,
      () => musicBrainzClient.searchReleaseGroups({
        limit: ALBUM_CANDIDATE_LIMIT,
        query: buildAlbumSearchQuery(normalizedQuery),
      }),
    );
    const albums = (payload['release-groups'] ?? []).map(normalizeAlbumSearchResult);

    return {
      limit: normalizedLimit,
      query: normalizedQuery,
      results: rankAlbumSearchResults(normalizedQuery, albums).slice(0, normalizedLimit),
      total: payload.count ?? 0,
    };
  }

  return {
    checkProviderHealth,
    searchAlbums,
    searchArtists,
  };
}
