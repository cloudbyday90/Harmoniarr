import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildArtworkRuntimePolicy,
  createArtworkPolicyService,
  resolveArtworkStoragePaths,
} from '../../src/server/artwork/artwork-policy-service.js';

test('resolveArtworkStoragePaths derives the documented artwork subtree from app data', () => {
  assert.deepEqual(resolveArtworkStoragePaths({ appDataPath: '/srv/harmoniarr/' }), {
    derivativesPath: '/srv/harmoniarr/artwork/derivatives',
    extractedPath: '/srv/harmoniarr/artwork/extracted',
    originalsPath: '/srv/harmoniarr/artwork/originals',
    root: '/srv/harmoniarr/artwork',
    tempPath: '/srv/harmoniarr/artwork/tmp',
  });
});

test('buildArtworkRuntimePolicy converts settings into shared worker-facing policy', () => {
  const policy = buildArtworkRuntimePolicy({
    appDataPath: '/srv/harmoniarr',
    settingsPayload: {
      settings: {
        artwork: {
          fetchEnabled: true,
          maxOriginalDimensionPixels: 4096,
          maxOriginalFileSizeBytes: 33554432,
          unassignedRetentionDays: 120,
        },
      },
    },
  });

  assert.deepEqual(policy, {
    cleanup: {
      unassignedRetentionDays: 120,
    },
    fetch: {
      dailyQuotaLimit: 1000,
      enabled: true,
    },
    limits: {
      maxOriginalDimensionPixels: 4096,
      maxOriginalFileSizeBytes: 33554432,
    },
    storage: {
      derivativesPath: '/srv/harmoniarr/artwork/derivatives',
      extractedPath: '/srv/harmoniarr/artwork/extracted',
      originalsPath: '/srv/harmoniarr/artwork/originals',
      root: '/srv/harmoniarr/artwork',
      tempPath: '/srv/harmoniarr/artwork/tmp',
    },
  });
});

test('createArtworkPolicyService reuses the shared settings payload for overview generation', async (t) => {
  const settingsPayload = {
    settings: {
      artwork: {
        fetchEnabled: true,
        maxOriginalDimensionPixels: 4000,
        maxOriginalFileSizeBytes: 20971520,
        unassignedRetentionDays: 90,
      },
    },
  };
  const settingsService = {
    buildSettingsPayload: t.mock.fn(async () => settingsPayload),
  };
  const artworkPolicyService = createArtworkPolicyService({
    appDataPath: '/app/data',
    settingsService,
  });

  const overview = await artworkPolicyService.buildArtworkOverview();

  assert.equal(settingsService.buildSettingsPayload.mock.callCount(), 1);
  assert.deepEqual(overview, {
    cleanup: {
      unassignedRetentionDays: 90,
    },
    fetch: {
      dailyQuotaLimit: 1000,
      enabled: true,
    },
    limits: {
      maxOriginalDimensionPixels: 4000,
      maxOriginalFileSizeBytes: 20971520,
    },
    storage: {
      derivativesPath: '/app/data/artwork/derivatives',
      extractedPath: '/app/data/artwork/extracted',
      originalsPath: '/app/data/artwork/originals',
      root: '/app/data/artwork',
      tempPath: '/app/data/artwork/tmp',
    },
  });
});