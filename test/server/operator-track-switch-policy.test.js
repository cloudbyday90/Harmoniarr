/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isReplacedSongPick } from '../../src/server/metadata/operator-track-scope-policy.js';

const track = (position, extra = {}) => ({ metadataTrackId: `track-${position}`, metadataReleaseId: 'release', recordingMbid: `recording-${position}`,
  title: `Song ${position}`, mediumPosition: 1, trackPosition: position, lengthMs: 2000, ...extra });
const scope = (mode, ...tracks) => ({ version: 1, mode, metadataReleaseId: 'release', tracks });
const song = scope('tracks', track(1));

test('a song request is replaced when the pick is another song, the whole album or nothing', () => {
  for (const pick of [scope('tracks', track(2)), scope('release', track(1), track(2)), null, undefined]) assert.equal(isReplacedSongPick(song, pick), true);
  assert.equal(isReplacedSongPick(song, scope('tracks', track(1, { title: 'Corrected title' }))), true, 'An outdated description can no longer be delivered');
});

test('a song request stays when it is still the pick, or when the pick is unclear', () => {
  assert.equal(isReplacedSongPick(song, structuredClone(song)), false);
  assert.equal(isReplacedSongPick(song, scope('unresolved')), false);
  assert.equal(isReplacedSongPick(song, scope('tracks', track(1), track(2))), false, 'Two songs at once cannot be downloaded yet');
});

test('a request for the whole album is never replaced by a pick', () => {
  for (const request of [null, undefined, scope('release', track(1))]) assert.equal(isReplacedSongPick(request, scope('tracks', track(2))), false);
});