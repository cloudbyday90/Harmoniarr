/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * Licensed under GPL-3.0-or-later. See LICENSE.
 */
import { watch } from 'vue';
import { buildReleaseArtworkRequests, getPreferredReleaseArtwork } from '../lib/release-artwork-resolve.js';
import { useArtworkBatchResolve } from './useArtworkBatchResolve.js';

/**
 * Covers for a list of albums that keeps refreshing. Each cover is asked for once. An album without a cover is asked
 * about again when its status changes, because it can gain a cover when its songs arrive.
 *
 * @param {object} options
 * @param {() => Array<object>} options.getAlbums - The albums on screen.
 * @param {(album: object) => object} [options.releaseOf] - Gives the release that an entry of the list stands for.
 * @param {(album: object) => string | null} [options.statusOf]
 */
export function useAlbumCovers({
  createArtworkBatchResolve = useArtworkBatchResolve,
  getAlbums,
  releaseOf = (album) => album,
  statusOf = () => null,
}) {
  const { getResolved, resolve } = createArtworkBatchResolve();
  const asked = new Set();
  const getAlbumCover = (album) => getPreferredReleaseArtwork(getResolved, album ? releaseOf(album) : null);

  watch(() => getAlbums().map((album) => ({ album, status: statusOf(album) })), async (entries) => {
    const releases = [];
    const newKeys = [];
    for (const { album, status } of entries) {
      const release = releaseOf(album);
      const key = [...buildReleaseArtworkRequests([release]).map(({ ownerId }) => ownerId), status].join(':');
      if (asked.has(key) || getAlbumCover(album)) continue;
      asked.add(key);
      newKeys.push(key);
      releases.push(release);
    }

    const artworkRequests = buildReleaseArtworkRequests(releases);
    if (artworkRequests.length === 0) return;
    const outcome = await resolve(artworkRequests);
    if (outcome?.failedBatches > 0) for (const key of newKeys) asked.delete(key);
  }, { immediate: true });

  return { getAlbumCover };
}
