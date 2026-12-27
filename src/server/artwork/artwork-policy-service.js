/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <https://www.gnu.org/licenses/>.
 */

import { posix as path } from 'node:path';
import { createSettingsService } from '../settings-service.js';

function normalizeAppDataPath(value) {
  if (typeof value !== 'string') {
    throw new Error('appDataPath must be a string');
  }

  const normalized = value.trim();
  if (!normalized.startsWith('/')) {
    throw new Error('appDataPath must be an absolute in-container path');
  }

  return normalized.length > 1 ? normalized.replace(/\/+$/, '') : normalized;
}

export function resolveArtworkStoragePaths({
  appDataPath = process.env.HARMONIARR_APPDATA ?? '/app/data',
} = {}) {
  const normalizedAppDataPath = normalizeAppDataPath(appDataPath);
  const root = path.join(normalizedAppDataPath, 'artwork');

  return {
    derivativesPath: path.join(root, 'derivatives'),
    extractedPath: path.join(root, 'extracted'),
    originalsPath: path.join(root, 'originals'),
    root,
    tempPath: path.join(root, 'tmp'),
  };
}

export function buildArtworkRuntimePolicy({
  appDataPath = process.env.HARMONIARR_APPDATA ?? '/app/data',
  settingsPayload = {},
} = {}) {
  const artworkSettings = settingsPayload.settings?.artwork ?? {};

  return {
    cleanup: {
      unassignedRetentionDays: artworkSettings.unassignedRetentionDays ?? 90,
    },
    fetch: {
      dailyQuotaLimit: artworkSettings.dailyQuotaLimit ?? 1000,
      enabled: artworkSettings.fetchEnabled ?? true,
    },
    limits: {
      maxOriginalDimensionPixels: artworkSettings.maxOriginalDimensionPixels ?? 4000,
      maxOriginalFileSizeBytes: artworkSettings.maxOriginalFileSizeBytes ?? 20 * 1024 * 1024,
    },
    storage: resolveArtworkStoragePaths({ appDataPath }),
  };
}

export function createArtworkPolicyService({
  appDataPath = process.env.HARMONIARR_APPDATA ?? '/app/data',
  settingsService = createSettingsService(),
} = {}) {
  function buildArtworkOverviewFromSettingsPayload(settingsPayload) {
    return buildArtworkRuntimePolicy({ appDataPath, settingsPayload });
  }

  async function buildArtworkOverview() {
    const settingsPayload = await settingsService.buildSettingsPayload();
    return buildArtworkOverviewFromSettingsPayload(settingsPayload);
  }

  async function getArtworkRuntimePolicy() {
    const settingsPayload = await settingsService.buildSettingsPayload();
    return buildArtworkRuntimePolicy({ appDataPath, settingsPayload });
  }

  return {
    buildArtworkOverview,
    buildArtworkOverviewFromSettingsPayload,
    getArtworkRuntimePolicy,
  };
}