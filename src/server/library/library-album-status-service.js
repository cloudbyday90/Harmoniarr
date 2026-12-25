/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import { createApiError } from '../auth.js';

const MAX_ALBUMS = 50;
const uuidPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u;

/** An unusable ID is skipped, so it cannot hide the labels of the other albums. */
function normalizeReleaseGroupIds(releaseGroupIds) {
  const ids = [...new Set(releaseGroupIds.map((id) => id.trim().toLowerCase()).filter((id) => uuidPattern.test(id)))];
  if (ids.length > MAX_ALBUMS) {
    throw createApiError(400, 'validation_error', `releaseGroupIds can name at most ${MAX_ALBUMS} albums`);
  }
  return ids;
}

function toAlbumStatus(fulfillmentCode) {
  switch (fulfillmentCode) {
    case 'downloading':
    case 'import_pending':
      return 'downloading';
    case 'fulfilled':
      return 'in_library';
    // The request found the album in the library, and it is not there any more. It can be asked for again.
    case 'already_available':
      return null;
    default:
      return 'requested';
  }
}

/** Labels albums for one person. It never says that somebody else asked for one. */
export function createLibraryAlbumStatusService({ mediaRequestFulfillmentService, mediaRequestStore, releaseAvailabilityStore }) {
  async function buildAlbumStatuses({ appUserId, releaseGroupIds }) {
    const releaseGroupMbids = normalizeReleaseGroupIds(releaseGroupIds);
    if (releaseGroupMbids.length === 0) return {};

    const [albumsInLibrary, ownRequests] = await Promise.all([
      releaseAvailabilityStore.listAlbumsInLibrary({ releaseGroupMbids }),
      mediaRequestStore.listLatestAlbumRequests({ releaseGroupMbids, requestedForUserId: appUserId }),
    ]);
    const requests = await mediaRequestFulfillmentService.enrichMediaRequests(ownRequests.map(({ request }) => request));

    const statuses = {};
    ownRequests.forEach(({ releaseGroupMbid }, index) => {
      const status = toAlbumStatus(requests[index].fulfillmentStatus.code);
      if (status) statuses[releaseGroupMbid] = status;
    });
    for (const releaseGroupMbid of albumsInLibrary) statuses[releaseGroupMbid] = 'in_library';
    return statuses;
  }

  return { buildAlbumStatuses };
}
