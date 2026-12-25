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

import { createApiError } from '../api-error.js';
import { OPERATOR_TRACK_SCOPE_BLOCKER } from '../metadata/operator-track-scope-policy.js';

const SONG_DOWNLOAD_CHANGED = 'The song, its files or the people it is for have changed since it was chosen.';
export const SONG_DOWNLOAD_NOT_STARTED_MESSAGE = `This song download cannot start yet. ${SONG_DOWNLOAD_CHANGED}`;
export const SONG_DOWNLOAD_NOT_ADDED_MESSAGE = `This song download cannot be added yet. ${SONG_DOWNLOAD_CHANGED}`;

/** One song download that fails its own checks must not stop the others. */
export function isSongDownloadRefusal(error) {
  return error?.code === OPERATOR_TRACK_SCOPE_BLOCKER;
}

export function normalizeStageSummaryLimit(value) {
  if (value == null || value === '') {
    return 25;
  }

  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1000) {
    throw createApiError(400, 'validation_error', 'limit must be an integer between 1 and 1000');
  }

  return parsed;
}

export function buildCandidatePlanningSummary(preview) {
  return {
    blockerCount: preview?.validation?.blockers?.length ?? 0,
    canPreview: preview?.validation?.canPreview ?? false,
    libraryFolderPath: preview?.library?.previewFolderPath ?? null,
    primaryBlocker: preview?.validation?.blockers?.[0]?.message ?? null,
    primaryWarning: preview?.validation?.warnings?.[0]?.message ?? null,
    resolutionStrategy: preview?.source?.resolutionStrategy ?? null,
    sourceFolderPath: preview?.source?.resolvedFolderPath ?? preview?.source?.sourceFolderPath ?? null,
    stagingFolderPath: preview?.staging?.previewFolderPath ?? null,
    warningCount: preview?.validation?.warnings?.length ?? 0,
  };
}

function buildMusicQueueContext(candidate) {
  const context = candidate?.normalizedPayload?.musicQueue;
  if (!context || typeof context !== 'object') {
    return null;
  }

  const profileCode = typeof context.profileCode === 'string' && context.profileCode.trim()
    ? context.profileCode.trim()
    : null;
  const qualityOverride = context.qualityOverride && typeof context.qualityOverride === 'object'
    ? context.qualityOverride
    : null;
  const wantedReleaseId = typeof context.wantedReleaseId === 'string' && context.wantedReleaseId.trim()
    ? context.wantedReleaseId.trim()
    : typeof qualityOverride?.wantedReleaseId === 'string' && qualityOverride.wantedReleaseId.trim()
      ? qualityOverride.wantedReleaseId.trim()
      : null;
  const wantedReleaseIds = Array.isArray(context.wantedReleaseIds)
    ? [...new Set(context.wantedReleaseIds
      .filter((id) => typeof id === 'string' && id.trim())
      .map((id) => id.trim()))]
    : [];
  if (wantedReleaseId && !wantedReleaseIds.includes(wantedReleaseId)) {
    wantedReleaseIds.unshift(wantedReleaseId);
  }

  if (!profileCode && !qualityOverride && wantedReleaseIds.length === 0) {
    return null;
  }

  return {
    profileCode,
    ...(Object.hasOwn(context, 'operatorTrackScopes') ? { operatorTrackScopes: structuredClone(context.operatorTrackScopes) } : {}),
    ...(Object.hasOwn(context, 'operatorTrackParticipants') ? { operatorTrackParticipants: structuredClone(context.operatorTrackParticipants) } : {}),
    ...(typeof context.minimumBitrateKbps === 'number' && Number.isFinite(context.minimumBitrateKbps)
      && context.minimumBitrateKbps >= 256 && context.minimumBitrateKbps <= 10_000 ? { minimumBitrateKbps: context.minimumBitrateKbps } : {}),
    ...(qualityOverride ? { qualityOverride } : {}),
    ...(wantedReleaseIds[0] ? { wantedReleaseId: wantedReleaseIds[0] } : {}),
    ...(wantedReleaseIds.length > 1 ? { wantedReleaseIds } : {}),
  };
}

export function buildStageCandidateBase(candidate, preview) {
  return {
    fileCount: candidate.fileCount,
    folderPath: candidate.folderPath,
    id: candidate.id,
    downloadAttemptCount: candidate.downloadAttemptCount ?? 0,
    lockedFileCount: candidate.lockedFileCount,
    musicQueueContext: buildMusicQueueContext(candidate),
    planning: buildCandidatePlanningSummary(preview),
    releaseIdentity: preview?.naming?.releaseIdentity ?? null,
    requestOwnership: candidate.normalizedPayload?.requestOwnership ?? null,
    selectionReason: candidate.selectionReason ?? null,
    sourceProvider: candidate.sourceProvider,
    sourceSearchId: candidate.sourceSearchId,
    totalSizeBytes: candidate.totalSizeBytes,
    uploaderReputation: candidate.uploaderReputation ?? null,
    username: candidate.username,
  };
}
