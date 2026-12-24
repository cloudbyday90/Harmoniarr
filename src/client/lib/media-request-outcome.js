/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

/**
 * Explains a saved request that did not simply join the queue. Returns null for
 * an ordinary new request, so callers keep their own wording for that.
 */
export function describeMediaRequestOutcome(mediaRequest, currentUserId) {
  const title = mediaRequest?.trackTitle ?? mediaRequest?.releaseTitle ?? null;
  if (!title || !mediaRequest.artistName) return null;
  const music = `${title} by ${mediaRequest.artistName}`;
  if (mediaRequest.requestState === 'already_exists') return `${music} is already in the library.`;
  if (mediaRequest.requestState === 'needs_review') return `${music} was saved, but it did not match an album. Search for it and pick the album to start the download.`;
  if (mediaRequest.alreadyRequested) {
    const person = mediaRequest.requestedForUser;
    const isOwn = !person?.username || person.id === currentUserId;
    return `${music} is already in ${isOwn ? 'your' : `${person.username}'s`} requests.`;
  }
  return null;
}
