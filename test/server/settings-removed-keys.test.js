/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * Licensed under GPL-3.0-or-later. See LICENSE.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadSettings } from '../../src/server/settings.js';

test('settings that an older version saved and nothing uses any more are ignored', async () => {
  const settings = await loadSettings({ query: async () => ({ rows: [
    { namespace: 'artwork', setting_key: 'fanartTvEnabled', setting_value: true },
    { namespace: 'artwork', setting_key: 'providerOrder', setting_value: ['fanartTv'] },
    { namespace: 'providers', setting_key: 'fanartTvEnabled', setting_value: true },
    { namespace: 'providers', setting_key: 'spotifyEnabled', setting_value: true },
  ] }) });

  assert.equal('fanartTvEnabled' in settings.artwork, false);
  assert.equal('providerOrder' in settings.artwork, false);
  assert.equal('fanartTvEnabled' in settings.providers, false);
  assert.equal(settings.providers.spotifyEnabled, true);
});
