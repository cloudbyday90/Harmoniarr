/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

const defaultRetryDelayMs = 30_000;
const retryReasons = new Set(['run_in_progress', 'tick_in_progress']);

/**
 * Asks the discovery heartbeat to search now instead of at its next interval.
 * The heartbeat keeps every maintenance and slskd check. When it cannot start,
 * the request stays pending and the next ordinary heartbeat starts it.
 */
export function createLibraryRequestSearchStarter({
  clearTimeoutFn = clearTimeout,
  retryDelayMs = defaultRetryDelayMs,
  setTimeoutFn = setTimeout,
} = {}) {
  let tick = null;
  let running = false;
  let pending = false;
  let starting = false;
  let retryTimer = null;

  async function startSearch() {
    if (!running || !tick || !pending || starting || retryTimer) return;
    starting = true;
    let result;
    try {
      result = await tick();
    } catch {
      result = { reason: 'error', skipped: true };
    }
    starting = false;
    if (result?.skipped === false) {
      // Only a request saved while the heartbeat worked is still pending.
      void startSearch();
    } else if (running && pending && retryReasons.has(result?.reason)) {
      retryTimer = setTimeoutFn(() => {
        retryTimer = null;
        void startSearch();
      }, retryDelayMs);
      retryTimer?.unref?.();
    }
  }

  return {
    connect(heartbeatTick) {
      tick = heartbeatTick;
    },
    requestSearch() {
      pending = true;
      void startSearch();
    },
    /** The heartbeat takes the request before it works, and returns it if it could not start. */
    returnRequest() {
      pending = true;
    },
    takeRequest() {
      const taken = pending;
      pending = false;
      return taken;
    },
    start() {
      running = true;
      void startSearch();
    },
    stop() {
      running = false;
      if (retryTimer) clearTimeoutFn(retryTimer);
      retryTimer = null;
    },
  };
}
