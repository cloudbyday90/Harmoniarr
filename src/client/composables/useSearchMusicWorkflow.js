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

import { computed, onScopeDispose, ref } from 'vue';
import { getErrorMessage } from '../lib/error-utils.js';
import {
  searchMusicBrainzAlbums as defaultSearchAlbums,
  searchMusicBrainzArtists as defaultSearchArtists,
} from '../lib/metadata-api.js';
import { buildReleaseArtworkRequests } from '../lib/release-artwork-resolve.js';

const ARTIST_LIMIT = 10;
const ALBUM_LIMIT = 24;

/**
 * Searches MusicBrainz for artists and albums at the same time. A new search
 * stops the one before it, and one half can fail without losing the other.
 */
export function useSearchMusicWorkflow({
  resolveArtworkFn = async () => {},
  searchAlbums = defaultSearchAlbums,
  searchArtists = defaultSearchArtists,
  toErrorMessage = getErrorMessage,
} = {}) {
  const musicAlbumResults = ref([]);
  const musicArtistResults = ref([]);
  const hasMissingResults = ref(false);
  const hasMusicSearched = ref(false);
  const isMusicSearching = ref(false);
  const musicSearchError = ref('');
  let controller = null;

  const hasMusicResults = computed(() => musicArtistResults.value.length + musicAlbumResults.value.length > 0);

  /** Empty text goes back to the page as it was before the first search. */
  async function runMusicSearch(text) {
    const query = String(text ?? '').trim();
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;

    musicArtistResults.value = [];
    musicAlbumResults.value = [];
    musicSearchError.value = '';
    hasMissingResults.value = false;
    hasMusicSearched.value = Boolean(query);
    isMusicSearching.value = Boolean(query);
    if (!query) return;

    const [artists, albums] = await Promise.allSettled([
      searchArtists({ limit: ARTIST_LIMIT, query, signal }),
      searchAlbums({ limit: ALBUM_LIMIT, query, signal }),
    ]);
    if (signal.aborted) return;

    isMusicSearching.value = false;
    const failures = [artists, albums].filter(({ status }) => status === 'rejected');
    if (failures.length === 2) {
      musicSearchError.value = toErrorMessage(failures[0].reason, 'Search failed. Please try again.');
      return;
    }

    hasMissingResults.value = failures.length === 1;
    musicArtistResults.value = artists.value?.search?.results ?? [];
    musicAlbumResults.value = albums.value?.search?.results ?? [];

    const artworkRequests = [
      ...musicArtistResults.value.filter((artist) => artist?.id).map((artist) => ({
        artworkRole: 'artist_thumbnail',
        ownerId: artist.id,
        ownerType: 'musicbrainz_artist',
      })),
      ...buildReleaseArtworkRequests(musicAlbumResults.value),
    ];
    if (artworkRequests.length > 0) void resolveArtworkFn(artworkRequests);
  }

  onScopeDispose(() => controller?.abort(), true);

  return {
    hasMissingResults,
    hasMusicResults,
    hasMusicSearched,
    isMusicSearching,
    musicAlbumResults,
    musicArtistResults,
    musicSearchError,
    runMusicSearch,
  };
}
