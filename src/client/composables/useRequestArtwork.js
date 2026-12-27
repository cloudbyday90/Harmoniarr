/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * Licensed under GPL-3.0-or-later. See LICENSE.
 */
import { toValue, watch } from 'vue';
import { buildReleaseArtworkRequests, getPreferredReleaseArtwork, getRequestRelease } from '../lib/release-artwork-resolve.js';
import { getRequestStatusCode } from '../lib/request-status.js';
import { useArtworkBatchResolve } from './useArtworkBatchResolve.js';

/**
 * Covers for a list of requests that keeps refreshing. Each cover is asked for once, and again when its request moves
 * on, because an album can gain a cover when its songs arrive.
 */
export function useRequestArtwork({ requests, createArtworkBatchResolve = useArtworkBatchResolve }) {
  const { getResolved, resolve } = createArtworkBatchResolve();
  const asked = new Set();

  watch(() => toValue(requests), async (list) => {
    const releases = [];
    const newKeys = [];
    for (const request of list ?? []) {
      const release = getRequestRelease(request);
      const key = [release.musicbrainzReleaseId, release.releaseGroupId, getRequestStatusCode(request)].join(':');
      if (asked.has(key)) continue;
      asked.add(key);
      newKeys.push(key);
      releases.push(release);
    }

    const artworkRequests = buildReleaseArtworkRequests(releases);
    if (artworkRequests.length === 0) return;
    const outcome = await resolve(artworkRequests);
    if (outcome?.failedBatches > 0) for (const key of newKeys) asked.delete(key);
  }, { immediate: true });

  return {
    getRequestArtwork: (request) => getPreferredReleaseArtwork(getResolved, getRequestRelease(request)),
  };
}
