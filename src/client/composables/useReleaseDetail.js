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

import { computed, readonly, ref } from 'vue';
import { fetchReleaseGroupTracklist, markReleaseCanonical } from '../lib/metadata-api.js';
import { useReleaseEditionPages } from './useReleaseEditionPages.js';
import { getErrorMessage } from '../lib/error-utils.js';

/**
 * Data composable for the release detail modal.
 *
 * Loads release details via a single tracklist endpoint call. Supports edition
 * switching and admin-only "set as default" canonical override.
 *
 * @param {object} [options]
 * @param {function} [options.fetchTracklist] - Override for testing.
 * @param {function} [options.setCanonical] - Override for testing.
 */
export function useReleaseDetail({
  fetchTracklist = fetchReleaseGroupTracklist,
  setCanonical = markReleaseCanonical,
  fetchEditions,
} = {}) {
  const release = ref(null);
  const media = ref([]);
  const ownership = ref(null);
  const editionPages = useReleaseEditionPages({ fetchEditions });
  const allReleases = editionPages.results;
  let activeGroup = null;
  const requestState = ref(null);
  const requesters = ref([]);
  const source = ref(null);
  const loading = ref(false);
  const error = ref(null);
  const canonicalError = ref(null);
  const isSavingCanonical = ref(false);

  let abortController = null;
  let generation = 0;
  const failedRead = ref(null);
  const canRetry = computed(() => Boolean(failedRead.value && error.value)
    && !loading.value && !isSavingCanonical.value);

  function clearData() {
    release.value = null;
    media.value = [];
    ownership.value = null;

    requestState.value = null;
    requesters.value = [];
    source.value = null;
  }

  // Invalidates presentation work; it does not undo a canonical mutation on the server.
  function cancel({ preserveEditions = false } = {}) {
    if (preserveEditions) editionPages.pause();
    else {
      editionPages.reset();
      activeGroup = null;
    }
    generation += 1;
    abortController?.abort();
    abortController = null;
    failedRead.value = null;
    clearData();
    loading.value = false;
    error.value = null;
    canonicalError.value = null;
    isSavingCanonical.value = false;
  }

  async function load(releaseGroupMbid, { preferReleaseMbid = null, preferReleaseId = null } = {}) {
    cancel({ preserveEditions: activeGroup === releaseGroupMbid });
    if (typeof releaseGroupMbid !== 'string' || !releaseGroupMbid.trim()) return;
    activeGroup = releaseGroupMbid;
    const token = generation;
    abortController = new AbortController();
    const { signal } = abortController;
    loading.value = true;

    try {
      const data = await fetchTracklist(releaseGroupMbid, {
        preferReleaseMbid,
        preferReleaseId,
        signal,
      });
      if (token !== generation || signal.aborted) return;
      release.value = data?.release ?? null;
      media.value = Array.isArray(data?.media) ? data.media : [];
      ownership.value = data?.ownership ?? null;
      editionPages.accept(releaseGroupMbid, Array.isArray(data?.allReleases) ? data.allReleases : [], data?.editionPage);
      if (data?.release) editionPages.merge([data.release]);
      requestState.value = data?.requestState ?? null;
      requesters.value = Array.isArray(data?.requesters) ? data.requesters : [];
      source.value = data?.source ?? null;
    } catch (err) {
      if (token !== generation || signal.aborted || err?.name === 'AbortError') return;
      failedRead.value = { releaseGroupMbid, preferReleaseMbid, preferReleaseId };
      const message = getErrorMessage(err, 'Could not load release details.');
      error.value = message.trim() ? message : 'Could not load release details.';
    } finally {
      if (token === generation) {
        loading.value = false;
        abortController = null;
      }
    }
  }

  function retry() {
    if (!canRetry.value) return;
    const { releaseGroupMbid, preferReleaseMbid, preferReleaseId } = failedRead.value;
    return load(releaseGroupMbid, { preferReleaseMbid, preferReleaseId });
  }

  function switchEdition(releaseGroupMbid, releaseId) {
    return load(releaseGroupMbid, { preferReleaseId: releaseId });
  }

  async function setDefaultEdition(releaseGroupMbid, releaseId) {
    if (!releaseId || !releaseGroupMbid || isSavingCanonical.value) return;
    const token = generation;
    canonicalError.value = null;
    isSavingCanonical.value = true;
    try {
      await setCanonical(releaseId);
      if (token !== generation) return;
      // Reload only while the initiating dialog context is still current.
      await load(releaseGroupMbid, { preferReleaseId: releaseId });
    } catch (err) {
      if (token === generation) canonicalError.value = getErrorMessage(err, 'Could not update default edition.');
    } finally {
      if (token === generation) isSavingCanonical.value = false;
    }
  }

  return {
    release: readonly(release),
    media: readonly(media),
    ownership: readonly(ownership),
    allReleases,
    editionsLoading: editionPages.loading,
    editionsError: editionPages.error,
    editionsLoadedCount: editionPages.loadedCount,
    canLoadMoreEditions: editionPages.hasMore,
    loadMoreEditions: () => !loading.value && !isSavingCanonical.value && !error.value
      ? editionPages.loadMore() : Promise.resolve(false),
    requestState: readonly(requestState),
    requesters: readonly(requesters),
    source: readonly(source),
    loading: readonly(loading),
    error: readonly(error),
    canonicalError: readonly(canonicalError),
    isSavingCanonical: readonly(isSavingCanonical),
    canRetry,
    retry,
    cancel,
    load,
    switchEdition,
    setDefaultEdition,
  };
}
