/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAlbumRequestLink } from '../../src/client/lib/album-request-link-presentation.js';

test('buildAlbumRequestLink names the viewer and, when the server sends them, everyone who asked', () => {
  const requestState = { requestId: 'req-1', requestedAt: '2026-01-01T00:00:00Z', status: 'needs_fetch' };

  assert.deepEqual(buildAlbumRequestLink({ requestState }), { names: null, own: 'You requested this' });
  assert.deepEqual(buildAlbumRequestLink({ requesters: ['alice', 'bob'] }), { names: 'Requested by alice, bob', own: null });
  assert.deepEqual(buildAlbumRequestLink({ requesters: ['alice'], requestState }), {
    names: 'Requested by alice',
    own: 'You requested this',
  });
  assert.deepEqual(buildAlbumRequestLink({ requesters: [], requestState: null }), { names: null, own: null });
  assert.deepEqual(buildAlbumRequestLink(), { names: null, own: null });
});
