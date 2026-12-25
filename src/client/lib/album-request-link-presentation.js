/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

/**
 * Says who asked for an album. The server sends `requesters` to admins only.
 */
export function buildAlbumRequestLink({ requesters = [], requestState = null } = {}) {
  return {
    names: requesters.length > 0 ? `Requested by ${requesters.join(', ')}` : null,
    own: requestState ? 'You requested this' : null,
  };
}
