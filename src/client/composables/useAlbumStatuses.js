/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import { computed, onScopeDispose, ref, watch } from 'vue';
import { fetchAlbumStatuses } from '../lib/library-api.js';
import { getReleaseGroupMbid } from '../lib/release-normalization.js';
import { sessionStore } from '../state/session.js';

const GROUP_SIZE = 50;
const CHANGING_STATUSES = new Set(['requested', 'downloading']);

/**
 * Keeps the status of every album on screen, for the signed-in person only.
 * Cards stay usable when a lookup fails: they show their last known label, or
 * the Request button, and the server already prevents double requests.
 *
 * @param {object} options
 * @param {() => Array<object>} options.getReleases - The albums on screen.
 */
export function useAlbumStatuses({
  fetchStatuses = fetchAlbumStatuses,
  getCurrentUserId = () => sessionStore.state.user?.id ?? null,
  getReleases,
  pollIntervalMs = 30_000,
}) {
  // What the server said. `null` means that the album can be requested.
  const answers = ref(new Map());
  const askedForHere = ref(new Set());
  const inFlight = new Set();
  let controller = new AbortController();

  const albumIds = computed(() => [...new Set(getReleases().map(getReleaseGroupMbid).filter(Boolean))]);

  async function lookUpGroup(ids) {
    const { signal } = controller;
    for (const id of ids) inFlight.add(id);
    try {
      const payload = await fetchStatuses({ releaseGroupIds: ids, signal });
      if (signal.aborted) return;
      const onScreen = new Set(albumIds.value);
      for (const id of ids) {
        if (onScreen.has(id)) answers.value.set(id, payload?.statuses?.[id] ?? null);
      }
    } catch {
      // The next round asks again.
    } finally {
      if (!signal.aborted) {
        for (const id of ids) inFlight.delete(id);
      }
    }
  }

  function lookUp(ids) {
    for (let start = 0; start < ids.length; start += GROUP_SIZE) {
      void lookUpGroup(ids.slice(start, start + GROUP_SIZE));
    }
  }

  function startOver() {
    controller.abort();
    controller = new AbortController();
    inFlight.clear();
    answers.value.clear();
    askedForHere.value.clear();
  }

  function statusOf(release) {
    const id = getReleaseGroupMbid(release);
    return answers.value.get(id) ?? (askedForHere.value.has(id) ? 'requested' : null);
  }

  /** Call after the viewer asked for an album for themselves. */
  function markRequested(release) {
    const id = getReleaseGroupMbid(release);
    if (!id) return;
    askedForHere.value.add(id);
    lookUp([id]);
  }

  watch(getCurrentUserId, () => {
    startOver();
    lookUp(albumIds.value);
  }, { flush: 'sync' });

  watch(albumIds, (ids) => {
    const onScreen = new Set(ids);
    for (const id of answers.value.keys()) {
      if (!onScreen.has(id)) answers.value.delete(id);
    }
    lookUp(ids.filter((id) => !answers.value.has(id) && !inFlight.has(id)));
  }, { immediate: true });

  const timer = setInterval(() => {
    if (globalThis.document?.hidden) return;
    lookUp(albumIds.value.filter((id) => !inFlight.has(id)
      && (!answers.value.has(id) || CHANGING_STATUSES.has(answers.value.get(id)))));
  }, pollIntervalMs);

  onScopeDispose(() => {
    clearInterval(timer);
    controller.abort();
  });

  return { markRequested, statusOf };
}
