/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */

// One album has one search, and it looks either for the whole album or for
// picked songs. The two are never mixed: people who picked a song get it when
// the album arrives, so they are not recipients of the album's download.

/** SQL: whether this evidence is about picked songs, including picks that still need review. */
export const isForPickedSongs = evidenceSql => `COALESCE(${evidenceSql} ? 'operatorTrackScope'
  AND ${evidenceSql} #>> '{operatorTrackScope,mode}' IS DISTINCT FROM 'release', FALSE)`;

/** SQL: whether a running download is for exactly this song pick. */
export const isSongDownloading = scopeSql => `EXISTS (SELECT 1 FROM import_candidates active
  WHERE active.status IN ('selected', 'downloading', 'import_pending')
    AND ${scopeSql}->>'mode' = 'tracks'
    AND active.normalized_payload @> jsonb_build_object('musicQueue',
      jsonb_build_object('operatorTrackScopes', jsonb_build_array(jsonb_build_object('scope', ${scopeSql})))))`;
