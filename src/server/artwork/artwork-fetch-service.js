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

import { createArtworkIngestionService } from './artwork-ingestion-service.js';
import { createArtworkAssignmentService } from './artwork-assignment-service.js';
import { createArtworkPolicyService } from './artwork-policy-service.js';
import { listArtworkAssignments } from './artwork-repository.js';
import { createArtworkImageDownloadService } from './artwork-image-download-service.js';
import { createArtworkFetchAdmission } from './artwork-fetch-admission.js';
import { resolveArtworkFetchBatch } from './artwork-fetch-batch.js';
import { normalizeArtworkFetchRequest } from './artwork-fetch-request.js';

const fanartRoleMap = {
  artistthumb: 'artist_thumbnail',
  artistbackground: 'artist_background',
  hdmusiclogo: 'artist_logo',
  musiclogo: 'artist_logo',
};

const theAudioDbRoleMap = {
  artistthumb: 'artist_thumbnail',
  artistwidethumb: 'artist_thumbnail',
  artistfanart: 'artist_background',
  artistfanart2: 'artist_background',
  artistfanart3: 'artist_background',
  artistfanart4: 'artist_background',
  artistlogo: 'artist_logo',
  artistclearart: 'artist_logo',
  artistbanner: 'artist_background',
  artistcutout: 'artist_thumbnail',
};

function buildResult(asset, sourceProvider) {
  return {
    assetId: asset.id,
    cached: false,
    dominantColor: {
      chroma: asset.dominantChroma,
      hue: asset.dominantHue,
      lightness: asset.dominantLightness,
    },
    sourceProvider,
    url: `/api/v1/artwork/assets/${asset.id}/file`,
  };
}

function buildStoredResult({ artworkAssetId, sourceProvider }) {
  return {
    assetId: artworkAssetId,
    cached: true,
    dominantColor: null,
    sourceProvider,
    url: `/api/v1/artwork/assets/${artworkAssetId}/file`,
  };
}

const emptyResult = { url: null, assetId: null, cached: false, sourceProvider: null, quotaExceeded: false };
const backoffResult = {
  url: null,
  assetId: null,
  cached: false,
  sourceProvider: null,
  quotaExceeded: false,
  retryBackoffActive: true,
  retryAfterAt: null,
};
const quotaExceededResult = { url: null, assetId: null, cached: false, sourceProvider: null, quotaExceeded: true };

/** Marks a picture service's own failure, so that a failure of ours never moves on to the next service. */
class PictureServiceFailure extends Error {}

async function askPictureService(request) {
  try {
    return await request();
  } catch (cause) {
    throw new PictureServiceFailure('A picture service failed', { cause });
  }
}

export function createArtworkFetchService({
  artworkPolicyService = createArtworkPolicyService(),
  artworkIngestionService = createArtworkIngestionService({ artworkPolicyService }),
  artworkAssignmentService = createArtworkAssignmentService(),
  artworkFetchBackoffService = null,
  artworkQuotaService = null,
  coverArtArchiveClient = null,
  fanartTvClient = null,
  theAudioDbClient = null,
  findSavedAlbumCover = async () => null,
  listArtworkAssignmentsFn = listArtworkAssignments,
  downloadImageFn = createArtworkImageDownloadService().downloadImageBuffer,
  artworkFetchAdmission = createArtworkFetchAdmission(),
} = {}) {
  const resolvedArtworkFetchBackoffService = artworkFetchBackoffService ?? {
    clearFailure: async () => {},
    recordFailure: async () => null,
    shouldBackoff: async () => ({ active: false, retryAfterAt: null }),
  };

  async function resolveFromCaa({ mbid, mbidType, ownerId, ownerType, artworkRole, limits, refresh = false }) {
    if (artworkQuotaService && await artworkQuotaService.isQuotaExceeded('coverArtArchive')) {
      return null;
    }

    const result = await askPictureService(() => coverArtArchiveClient.fetchFrontImage({ mbid, mbidType, limits }));
    if (!result) return null;

    if (artworkQuotaService) {
      await artworkQuotaService.incrementQuota('coverArtArchive');
    }

    const { asset } = await artworkIngestionService.ingestArtworkBuffer({
      buffer: result.buffer,
      sourceProvider: 'coverArtArchive',
      sourceUrl: result.sourceUrl,
      storageClass: 'provider_original',
    });

    await artworkAssignmentService.assignPreferredArtwork({
      artworkAssetId: asset.id,
      artworkRole,
      ownerId,
      ownerType,
      priority: 100,
      sourceProvider: 'coverArtArchive',
      sourceReference: mbid,
    });

    if (refresh) {
      await artworkAssignmentService.removeStaleAssignments({
        artworkAssetId: asset.id,
        artworkRole,
        ownerId,
        ownerType,
      });
    }

    return buildResult(asset, 'coverArtArchive');
  }

  async function resolveFromFanartTv({ ownerId, ownerType, artworkRole, limits, refresh = false }) {
    if (!fanartTvClient) return null;

    if (artworkQuotaService && await artworkQuotaService.isQuotaExceeded('fanartTv')) {
      return null;
    }

    const isArtist = ownerType === 'musicbrainz_artist';
    const isReleaseGroup = ownerType === 'musicbrainz_release_group';
    if (!isArtist && !isReleaseGroup) return null;

    const roleToImageType = {
      artist_thumbnail: 'artistthumb',
      artist_background: 'artistbackground',
      artist_logo: ['hdmusiclogo', 'musiclogo'],
      cover_front: 'albumcover',
    };

    const targetTypes = roleToImageType[artworkRole];
    if (!targetTypes) return null;

    const images = await askPictureService(() => (isArtist
      ? fanartTvClient.fetchArtistImages({ mbid: ownerId })
      : fanartTvClient.fetchAlbumImages({ mbid: ownerId })));

    if (!images || images.length === 0) return null;

    const typeList = Array.isArray(targetTypes) ? targetTypes : [targetTypes];
    const match = images.find((img) => typeList.includes(img.imageType));
    if (!match) return null;

    const buffer = await askPictureService(() => downloadImageFn(match.url, { sourceProvider: 'fanartTv', limits }));
    if (!buffer) return null;
    const resolvedRole = isReleaseGroup ? 'cover_front' : (fanartRoleMap[match.imageType] ?? artworkRole);

    const { asset } = await artworkIngestionService.ingestArtworkBuffer({
      buffer,
      sourceProvider: 'fanartTv',
      sourceUrl: match.url,
      storageClass: 'provider_original',
    });

    await artworkAssignmentService.assignPreferredArtwork({
      artworkAssetId: asset.id,
      artworkRole: resolvedRole,
      ownerId,
      ownerType,
      priority: 100,
      sourceProvider: 'fanartTv',
      sourceReference: ownerId,
    });

    if (refresh) {
      await artworkAssignmentService.removeStaleAssignments({
        artworkAssetId: asset.id,
        artworkRole: resolvedRole,
        ownerId,
        ownerType,
      });
    }

    if (artworkQuotaService) {
      await artworkQuotaService.incrementQuota('fanartTv');
    }

    return buildResult(asset, 'fanartTv');
  }

  async function resolveFromTheAudioDb({ ownerId, ownerType, artworkRole, limits, refresh = false }) {
    if (!theAudioDbClient) return null;
    if (ownerType !== 'musicbrainz_artist') return null;

    if (artworkQuotaService && await artworkQuotaService.isQuotaExceeded('theAudioDb')) {
      return null;
    }

    const roleToImageType = {
      artist_thumbnail: 'artistthumb',
      artist_background: 'artistfanart',
      artist_logo: 'artistlogo',
    };

    const targetImageType = roleToImageType[artworkRole];
    if (!targetImageType) return null;

    const images = await askPictureService(() => theAudioDbClient.fetchArtistImages({ mbid: ownerId }));
    if (!images || images.length === 0) return null;

    const match = images.find((img) => img.imageType === targetImageType)
      ?? images.find((img) =>
        artworkRole === 'artist_thumbnail' && ['artistthumb', 'artistwidethumb'].includes(img.imageType))
      ?? images.find((img) =>
        artworkRole === 'artist_background' && img.imageType.startsWith('artistfanart'))
      ?? images.find((img) =>
        artworkRole === 'artist_logo' && ['artistlogo', 'artistclearart'].includes(img.imageType));
    if (!match) return null;

    const buffer = await askPictureService(() => downloadImageFn(match.url, { sourceProvider: 'theAudioDb', limits }));
    if (!buffer) return null;
    const resolvedRole = theAudioDbRoleMap[match.imageType] ?? artworkRole;

    const { asset } = await artworkIngestionService.ingestArtworkBuffer({
      buffer,
      sourceProvider: 'theAudioDb',
      sourceUrl: match.url,
      storageClass: 'provider_original',
    });

    await artworkAssignmentService.assignPreferredArtwork({
      artworkAssetId: asset.id,
      artworkRole: resolvedRole,
      ownerId,
      ownerType,
      priority: 100,
      sourceProvider: 'theAudioDb',
      sourceReference: ownerId,
    });

    if (refresh) {
      await artworkAssignmentService.removeStaleAssignments({
        artworkAssetId: asset.id,
        artworkRole: resolvedRole,
        ownerId,
        ownerType,
      });
    }

    if (artworkQuotaService) {
      await artworkQuotaService.incrementQuota('theAudioDb');
    }

    return buildResult(asset, 'theAudioDb');
  }

  async function resolveOnlineArtwork({ ownerType, ownerId, artworkRole = 'cover_front', refresh = false }) {
    const policy = await artworkPolicyService.getArtworkRuntimePolicy();

    if (!refresh) {
      const assignments = await listArtworkAssignmentsFn({ ownerType, ownerId });
      const preferred = assignments.find((a) => a.isPreferred && a.artworkRole === artworkRole);

      if (preferred) {
        await resolvedArtworkFetchBackoffService.clearFailure({ artworkRole, ownerId, ownerType });
        return buildStoredResult(preferred);
      }
    }

    if (!policy.fetch.enabled) return { ...emptyResult };

    if (!refresh) {
      const retryState = await resolvedArtworkFetchBackoffService.shouldBackoff({ artworkRole, ownerId, ownerType });
      if (retryState.active) {
        return {
          ...backoffResult,
          retryAfterAt: retryState.retryAfterAt,
        };
      }
    }

    const isRelease = ownerType === 'musicbrainz_release';
    const isReleaseGroup = ownerType === 'musicbrainz_release_group';
    const isArtist = ownerType === 'musicbrainz_artist';
    const request = { artworkRole, limits: policy.limits, ownerId, ownerType, refresh };

    const pictureServices = [];
    if (coverArtArchiveClient && (isRelease || isReleaseGroup)) {
      const mbidType = isReleaseGroup ? 'release-group' : 'release';
      pictureServices.push(['coverArtArchive', () => resolveFromCaa({ ...request, mbid: ownerId, mbidType })]);
    }
    if (theAudioDbClient && isArtist) {
      pictureServices.push(['theAudioDb', () => resolveFromTheAudioDb(request)]);
    }
    if (fanartTvClient && (isReleaseGroup || isArtist)) {
      pictureServices.push(['fanartTv', () => resolveFromFanartTv(request)]);
    }

    let anyQuotaExceeded = false;
    let attemptedFetch = false;
    let firstFailure = null;

    for (const [provider, resolveFromService] of pictureServices) {
      if (artworkQuotaService && await artworkQuotaService.isQuotaExceeded(provider)) {
        anyQuotaExceeded = true;
        continue;
      }

      attemptedFetch = true;
      try {
        const result = await resolveFromService();
        if (result) {
          await resolvedArtworkFetchBackoffService.clearFailure({ artworkRole, ownerId, ownerType });
          return result;
        }
      } catch (error) {
        if (!(error instanceof PictureServiceFailure)) throw error;
        firstFailure ??= error;
      }
    }

    // A service that failed may still have the picture, so do not remember this as "no picture".
    if (firstFailure) throw firstFailure;

    if (!refresh && attemptedFetch && !anyQuotaExceeded) {
      const failureState = await resolvedArtworkFetchBackoffService.recordFailure({
        artworkRole,
        failureCode: 'artwork_unavailable',
        ownerId,
        ownerType,
      });
      return {
        ...emptyResult,
        retryAfterAt: failureState?.nextRetryAt ?? null,
        retryBackoffActive: false,
      };
    }

    return anyQuotaExceeded ? { ...quotaExceededResult } : { ...emptyResult };
  }

  async function resolveSavedCover({ artworkRole, ownerId, ownerType }) {
    if (artworkRole !== 'cover_front') return null;
    const saved = await findSavedAlbumCover({ ownerId, ownerType });
    return saved ? { ...buildStoredResult(saved), fromLibrary: true } : null;
  }

  /** Online pictures come first. An album without one shows the cover that a library scan saved from its songs. */
  async function resolveAdmittedArtwork(request) {
    let online;
    try {
      online = await resolveOnlineArtwork(request);
    } catch (error) {
      if (!(error instanceof PictureServiceFailure)) throw error;
      const saved = await resolveSavedCover(request);
      if (!saved) throw error.cause;
      return saved;
    }
    return online.url ? online : await resolveSavedCover(request) ?? online;
  }

  async function resolveArtwork(input) {
    const metadata = normalizeArtworkFetchRequest(input);
    return artworkFetchAdmission.run(() => resolveAdmittedArtwork(metadata), { signal: input.signal });
  }

  function resolveArtworkBatch(requests, { signal } = {}) {
    return resolveArtworkFetchBatch(requests, { resolveArtwork, emptyResult, signal });
  }

  return { resolveArtwork, resolveArtworkBatch };
}
