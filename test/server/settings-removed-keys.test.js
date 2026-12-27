/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * Licensed under GPL-3.0-or-later. See LICENSE.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadSettings } from '../../src/server/settings.js';

const removedSettings = {
  artwork: {
    derivativeCacheSizeMb: 2048,
    derivativeFormat: 'jpeg',
    derivativeRetentionDays: 14,
    derivativeSizes: [320, 640],
    fanartTvEnabled: true,
    providerOrder: ['fanartTv'],
    refetchMissingAutomatically: true,
    refreshAfterImport: false,
    refreshAfterLibraryScan: true,
    refreshAfterMetadataRefresh: false,
  },
  providers: { fanartTvEnabled: true },
  system: { logLevel: 'debug' },
};

test('settings that an older version saved and nothing uses any more are ignored', async () => {
  const removed = Object.entries(removedSettings).flatMap(([namespace, values]) => Object.entries(values)
    .map(([settingKey, value]) => ({ namespace, setting_key: settingKey, setting_value: value })));
  const settings = await loadSettings({ query: async () => ({ rows: [
    ...removed, { namespace: 'providers', setting_key: 'spotifyEnabled', setting_value: true },
  ] }) });

  assert.deepEqual(removed.filter((row) => row.setting_key in settings[row.namespace])
    .map((row) => `${row.namespace}.${row.setting_key}`), []);
  assert.equal(settings.providers.spotifyEnabled, true);
});
