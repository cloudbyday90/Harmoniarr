/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * Licensed under GPL-3.0-or-later. See LICENSE.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createBackupRestoreScopeApplyService } from '../../src/server/recovery/backup-restore-scope-apply-service.js';
import { getDefaultSettings, normalizeSettingsPatch } from '../../src/server/validators/settings-validator.js';

// Every setting a backup can contain. A backup holds all settings of the version that made it, so add new
// settings here and never take one out: when a setting is removed, list it as retired in the validator.
const everySavedSetting = {
  acquisition: [
    'autoIgnoreCooldownHours', 'autoIgnoreEnabled',
  ],
  artwork: [
    'captureEmbedded', 'captureFolderArtwork', 'dailyQuotaLimit', 'derivativeCacheSizeMb', 'derivativeFormat',
    'derivativeRetentionDays', 'derivativeSizes', 'fanartTvEnabled', 'fetchEnabled',
    'maxOriginalDimensionPixels', 'maxOriginalFileSizeBytes', 'providerOrder', 'refetchMissingAutomatically',
    'refreshAfterImport', 'refreshAfterLibraryScan', 'refreshAfterMetadataRefresh', 'unassignedRetentionDays',
  ],
  fidelity: [
    'spectralAuthenticMinCutoffHz', 'spectralMinSampleRateHz', 'spectralSuspiciousMinCutoffHz',
    'spectralTranscodeMidCutoffHz', 'trustHealthyEvidenceCount', 'trustHealthyMinSuccessRate',
    'trustWatchEvidenceCount', 'trustWatchFailureCount', 'trustWatchMaxSuccessRate',
  ],
  library: [
    'autoStartDownloadsAfterSelection', 'discoveryBatchSize', 'discoveryCooldownHours',
    'discoveryFallbackCooldownHours', 'maxSearchAttempts',
  ],
  naming: [
    'albumFolderFormat', 'artistFolderFormat', 'multiDiscTrackFilenameFormat', 'trackFilenameFormat',
  ],
  paths: [
    'downloadMappings', 'downloads', 'music', 'staging', 'transcodeTemp', 'userMusicRoots',
  ],
  providers: [
    'appleMusicEnabled', 'appleMusicKeyId', 'appleMusicStorefront', 'appleMusicTeamId', 'fanartTvEnabled',
    'playlistExpansionPolicy', 'requestTimeoutMs', 'spotifyClientId', 'spotifyEnabled', 'youtubeClientId',
    'youtubeEnabled',
  ],
  retention: [
    'operationRunMaxAgeDays', 'operationRunRetainCountPerType', 'outcomeEventMaxAgeDays',
  ],
  scoring: [
    'weightAudioDepth', 'weightCandidateTrackMatch', 'weightDuration', 'weightFormatConsistency',
    'weightFormatTier', 'weightPeerDelivery', 'weightTrackCount', 'weightUploaderReputation',
  ],
  security: [
    'csrfProtectionMode', 'enforceHttps', 'secureCookies', 'strictTransportSecurity',
  ],
  slskd: [
    'baseUrl', 'providerMode', 'requestTimeoutMs',
  ],
  system: [
    'baseUrl', 'logLevel',
  ],
};

test('a backup made by any earlier version can still be restored', async () => {
  const current = getDefaultSettings();
  const settings = Object.fromEntries(Object.entries(everySavedSetting).map(([namespace, keys]) => [namespace,
    Object.fromEntries(keys.map((key) => [key, key in current[namespace] ? current[namespace][key] : 'from an older version'])),
  ]));
  let updates;
  const restore = createBackupRestoreScopeApplyService({
    updateSettingsFn: async ({ patch }) => { updates = normalizeSettingsPatch(patch); },
  });

  const result = await restore.applyRestoreScopes({ artifactScope: ['settings'], parsedPayload: { data: { settings } } });

  assert.equal(result.settingsUpdated, true);
  assert.deepEqual(
    updates.map(({ namespace, settingKey }) => `${namespace}.${settingKey}`).sort(),
    Object.entries(current).flatMap(([namespace, keys]) => Object.keys(keys).map((key) => `${namespace}.${key}`)).sort(),
  );
});

test('the list of saved settings includes every current setting', () => {
  const missing = Object.entries(getDefaultSettings()).flatMap(([namespace, keys]) => Object.keys(keys)
    .filter((key) => !everySavedSetting[namespace]?.includes(key)).map((key) => `${namespace}.${key}`));

  assert.deepEqual(missing, []);
});

test('a setting that never existed is still refused', () => {
  assert.throws(() => normalizeSettingsPatch({ artwork: { fanartTvEnable: true } }),
    { status: 400, message: 'Unknown setting key: artwork.fanartTvEnable' });
});
