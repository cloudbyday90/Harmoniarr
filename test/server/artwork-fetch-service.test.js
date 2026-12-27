import assert from 'node:assert/strict';
import test from 'node:test';
import { createArtworkFetchService } from '../../src/server/artwork/artwork-fetch-service.js';

test('resolveArtwork returns null when fetch is disabled', async () => {
  const fetchService = createArtworkFetchService({
    artworkPolicyService: {
      getArtworkRuntimePolicy: async () => ({ fetch: { enabled: false } }),
    },
    listArtworkAssignmentsFn: async () => [],
  });

  const result = await fetchService.resolveArtwork({
    ownerId: 'mbid-1',
    ownerType: 'musicbrainz_release_group',
  });

  assert.equal(result.url, null);
  assert.equal(result.assetId, null);
  assert.equal(result.cached, false);
});

test('resolveArtwork returns cached assignment when one exists', async () => {
  let clearedFailure = false;
  const fetchService = createArtworkFetchService({
    artworkPolicyService: {
      getArtworkRuntimePolicy: async () => ({ fetch: { enabled: true } }),
    },
    artworkFetchBackoffService: {
      clearFailure: async () => { clearedFailure = true; },
      recordFailure: async () => { throw new Error('should not record failure for cached artwork'); },
      shouldBackoff: async () => ({ active: false, retryAfterAt: null }),
    },
    listArtworkAssignmentsFn: async () => [
      {
        artworkAssetId: 'asset-1',
        artworkRole: 'cover_front',
        isPreferred: true,
        sourceProvider: 'coverArtArchive',
      },
    ],
  });

  const result = await fetchService.resolveArtwork({
    artworkRole: 'cover_front',
    ownerId: 'mbid-1',
    ownerType: 'musicbrainz_release_group',
  });

  assert.equal(result.url, '/api/v1/artwork/assets/asset-1/file');
  assert.equal(result.assetId, 'asset-1');
  assert.equal(result.cached, true);
  assert.equal(result.sourceProvider, 'coverArtArchive');
  assert.equal(clearedFailure, true);
});

test('resolveArtwork returns null when no CAA client is configured', async () => {
  const fetchService = createArtworkFetchService({
    artworkPolicyService: {
      getArtworkRuntimePolicy: async () => ({ fetch: { enabled: true } }),
    },
    coverArtArchiveClient: null,
    listArtworkAssignmentsFn: async () => [],
  });

  const result = await fetchService.resolveArtwork({
    ownerId: 'mbid-1',
    ownerType: 'musicbrainz_release_group',
  });

  assert.equal(result.url, null);
  assert.equal(result.assetId, null);
});

test('resolveArtwork fetches from CAA and creates assignment', async () => {
  const fakeImageBuffer = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]);
  const fakeAsset = {
    id: 'new-asset-1',
    dominantChroma: 0.05,
    dominantHue: 210,
    dominantLightness: 0.45,
  };

  const fetchService = createArtworkFetchService({
    artworkPolicyService: {
      getArtworkRuntimePolicy: async () => ({ fetch: { enabled: true } }),
    },
    coverArtArchiveClient: {
      fetchFrontImage: async () => ({
        buffer: fakeImageBuffer,
        contentType: 'image/jpeg',
        sourceUrl: 'https://archive.org/download/test/image.jpg',
      }),
    },
    artworkIngestionService: {
      ingestArtworkBuffer: async () => ({
        absolutePath: '/tmp/test.jpg',
        asset: fakeAsset,
      }),
    },
    artworkAssignmentService: {
      assignPreferredArtwork: async () => ({}),
    },
    listArtworkAssignmentsFn: async () => [],
  });

  const result = await fetchService.resolveArtwork({
    ownerId: 'mbid-1',
    ownerType: 'musicbrainz_release_group',
    artworkRole: 'cover_front',
  });

  assert.equal(result.url, '/api/v1/artwork/assets/new-asset-1/file');
  assert.equal(result.assetId, 'new-asset-1');
  assert.equal(result.cached, false);
  assert.equal(result.sourceProvider, 'coverArtArchive');
  assert.equal(result.dominantColor.hue, 210);
});

test('resolveArtwork returns null when CAA has no artwork', async () => {
  let recordedFailure = null;
  const fetchService = createArtworkFetchService({
    artworkPolicyService: {
      getArtworkRuntimePolicy: async () => ({ fetch: { enabled: true } }),
    },
    artworkFetchBackoffService: {
      clearFailure: async () => {},
      recordFailure: async (failure) => {
        recordedFailure = {
          ...failure,
          nextRetryAt: '2026-05-15T13:00:00.000Z',
        };
        return recordedFailure;
      },
      shouldBackoff: async () => ({ active: false, retryAfterAt: null }),
    },
    coverArtArchiveClient: {
      fetchFrontImage: async () => null,
    },
    listArtworkAssignmentsFn: async () => [],
  });

  const result = await fetchService.resolveArtwork({
    ownerId: 'mbid-1',
    ownerType: 'musicbrainz_release_group',
  });

  assert.equal(result.url, null);
  assert.equal(result.assetId, null);
  assert.equal(result.retryAfterAt, '2026-05-15T13:00:00.000Z');
  assert.deepEqual(recordedFailure, {
    artworkRole: 'cover_front',
    failureCode: 'artwork_unavailable',
    nextRetryAt: '2026-05-15T13:00:00.000Z',
    ownerId: 'mbid-1',
    ownerType: 'musicbrainz_release_group',
  });
});

test('resolveArtwork returns null for unsupported owner types', async () => {
  const fetchService = createArtworkFetchService({
    artworkPolicyService: {
      getArtworkRuntimePolicy: async () => ({ fetch: { enabled: true } }),
    },
    coverArtArchiveClient: {
      fetchFrontImage: async () => { throw new Error('should not be called'); },
    },
    listArtworkAssignmentsFn: async () => [],
  });

  const result = await fetchService.resolveArtwork({
    ownerId: 'artist-1',
    ownerType: 'metadata_artist',
  });

  assert.equal(result.url, null);
});

test('resolveArtworkBatch resolves multiple requests', async () => {
  const fetchService = createArtworkFetchService({
    artworkPolicyService: {
      getArtworkRuntimePolicy: async () => ({ fetch: { enabled: true } }),
    },
    listArtworkAssignmentsFn: async ({ ownerId }) => {
      if (ownerId === 'cached-mbid') {
        return [{
          artworkAssetId: 'cached-asset',
          artworkRole: 'cover_front',
          isPreferred: true,
          sourceProvider: 'coverArtArchive',
        }];
      }
      return [];
    },
    coverArtArchiveClient: {
      fetchFrontImage: async () => null,
    },
  });

  const results = await fetchService.resolveArtworkBatch([
    { ownerType: 'musicbrainz_release_group', ownerId: 'cached-mbid' },
    { ownerType: 'musicbrainz_release_group', ownerId: 'uncached-mbid' },
  ]);

  const cachedKey = 'musicbrainz_release_group:cached-mbid:cover_front';
  const uncachedKey = 'musicbrainz_release_group:uncached-mbid:cover_front';

  assert.equal(results[cachedKey].cached, true);
  assert.equal(results[cachedKey].url, '/api/v1/artwork/assets/cached-asset/file');
  assert.equal(results[uncachedKey].url, null);
});

test('resolveArtworkBatch handles errors gracefully', async () => {
  const fetchService = createArtworkFetchService({
    artworkPolicyService: {
      getArtworkRuntimePolicy: async () => ({ fetch: { enabled: true } }),
    },
    listArtworkAssignmentsFn: async () => {
      throw new Error('DB error');
    },
  });

  const results = await fetchService.resolveArtworkBatch([
    { ownerType: 'musicbrainz_release_group', ownerId: 'mbid-1' },
  ]);

  const key = 'musicbrainz_release_group:mbid-1:cover_front';
  assert.equal(results[key].url, null);
});

test('resolveArtwork fetches artist thumbnail from Fanart.tv', async () => {
  const fakeAsset = { id: 'fanart-asset-1', dominantChroma: null, dominantHue: null, dominantLightness: null };
  const fakeImageBuffer = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]);

  const fetchService = createArtworkFetchService({
    artworkPolicyService: {
      getArtworkRuntimePolicy: async () => ({ fetch: { enabled: true } }),
    },
    listArtworkAssignmentsFn: async () => [],
    fanartTvClient: {
      fetchArtistImages: async () => [
        { imageType: 'artistthumb', url: 'https://assets.fanart.tv/thumb.jpg', id: '100', likes: 10 },
      ],
    },
    artworkIngestionService: {
      ingestArtworkBuffer: async () => ({ absolutePath: '/tmp/thumb.jpg', asset: fakeAsset }),
    },
    artworkAssignmentService: {
      assignPreferredArtwork: async () => ({}),
    },
    downloadImageFn: async () => fakeImageBuffer,
  });

  const result = await fetchService.resolveArtwork({
    ownerId: 'artist-mbid-1',
    ownerType: 'musicbrainz_artist',
    artworkRole: 'artist_thumbnail',
  });

  assert.equal(result.url, '/api/v1/artwork/assets/fanart-asset-1/file');
  assert.equal(result.assetId, 'fanart-asset-1');
  assert.equal(result.sourceProvider, 'fanartTv');
  assert.equal(result.cached, false);
});

test('resolveArtwork falls through to Fanart.tv for release groups when CAA returns nothing', async () => {
  const fakeAsset = { id: 'fanart-album-1', dominantChroma: null, dominantHue: null, dominantLightness: null };
  const fakeImageBuffer = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]);
  let clearedFailure = false;

  const fetchService = createArtworkFetchService({
    artworkPolicyService: {
      getArtworkRuntimePolicy: async () => ({ fetch: { enabled: true } }),
    },
    artworkFetchBackoffService: {
      clearFailure: async () => { clearedFailure = true; },
      recordFailure: async () => { throw new Error('should not record a failure when Fanart.tv succeeds'); },
      shouldBackoff: async () => ({ active: false, retryAfterAt: null }),
    },
    listArtworkAssignmentsFn: async () => [],
    coverArtArchiveClient: {
      fetchFrontImage: async () => null,
    },
    fanartTvClient: {
      fetchAlbumImages: async () => [
        { imageType: 'albumcover', url: 'https://assets.fanart.tv/album.jpg', id: '200', likes: 5 },
      ],
    },
    artworkIngestionService: {
      ingestArtworkBuffer: async () => ({ absolutePath: '/tmp/album.jpg', asset: fakeAsset }),
    },
    artworkAssignmentService: {
      assignPreferredArtwork: async () => ({}),
    },
    downloadImageFn: async () => fakeImageBuffer,
  });

  const result = await fetchService.resolveArtwork({
    ownerId: 'rg-mbid-1',
    ownerType: 'musicbrainz_release_group',
    artworkRole: 'cover_front',
  });

  assert.equal(result.sourceProvider, 'fanartTv');
  assert.equal(result.url, '/api/v1/artwork/assets/fanart-album-1/file');
  assert.equal(clearedFailure, true);
});

// Every service is asked through the real lookup; only the services themselves and storage are stand-ins.
function createFallbackFixture({ ingestArtworkBuffer, ...services }) {
  const recordedFailures = [];
  const usedQuotas = [];
  const asked = [];
  const track = (name, client) => Object.fromEntries(Object.entries(client).map(([method, answer]) => [method, async () => {
    asked.push(name);
    return answer();
  }]));
  const service = createArtworkFetchService({
    artworkPolicyService: { getArtworkRuntimePolicy: async () => ({ fetch: { enabled: true } }) },
    artworkFetchBackoffService: {
      clearFailure: async () => {},
      recordFailure: async (failure) => { recordedFailures.push(failure.failureCode); return null; },
      shouldBackoff: async () => ({ active: false, retryAfterAt: null }),
    },
    artworkQuotaService: {
      isQuotaExceeded: async () => false,
      incrementQuota: async (provider) => { usedQuotas.push(provider); },
    },
    artworkIngestionService: { ingestArtworkBuffer: ingestArtworkBuffer ?? (async () => ({ asset: { id: 'asset-1' } })) },
    artworkAssignmentService: { assignPreferredArtwork: async () => ({}) },
    listArtworkAssignmentsFn: async () => [],
    findSavedAlbumCover: services.findSavedAlbumCover,
    downloadImageFn: services.downloadImageFn ?? (async () => Buffer.from([0xFF])),
    ...Object.fromEntries(['coverArtArchiveClient', 'fanartTvClient', 'theAudioDbClient']
      .filter((name) => services[name]).map((name) => [name, track(name, services[name])])),
  });
  return { asked, recordedFailures, service, usedQuotas };
}

const unavailable = (code) => Object.assign(new Error(`${code} fixture`), { code });
const failing = (code) => () => { throw unavailable(code); };
const artistRequest = { artworkRole: 'artist_thumbnail', ownerId: 'artist-1', ownerType: 'musicbrainz_artist' };
const albumRequest = { artworkRole: 'cover_front', ownerId: 'album-1', ownerType: 'musicbrainz_release_group' };
const artistThumb = (url) => () => [{ imageType: 'artistthumb', url }];

test('an artist picture comes from Fanart.tv when TheAudioDB fails', async () => {
  const { service, usedQuotas } = createFallbackFixture({
    theAudioDbClient: { fetchArtistImages: failing('theaudiodb_unavailable') },
    fanartTvClient: { fetchArtistImages: artistThumb('https://assets.fanart.tv/thumb.jpg') },
  });

  assert.equal((await service.resolveArtwork(artistRequest)).sourceProvider, 'fanartTv');
  assert.deepEqual(usedQuotas, ['fanartTv']);
});

test('an artist picture comes from Fanart.tv when the TheAudioDB picture cannot be downloaded', async () => {
  const { service } = createFallbackFixture({
    theAudioDbClient: { fetchArtistImages: artistThumb('https://www.theaudiodb.com/thumb.jpg') },
    fanartTvClient: { fetchArtistImages: artistThumb('https://assets.fanart.tv/thumb.jpg') },
    downloadImageFn: async (url) => {
      if (url.includes('theaudiodb')) throw unavailable('artwork_image_unavailable');
      return Buffer.from([0xFF]);
    },
  });

  assert.equal((await service.resolveArtwork(artistRequest)).sourceProvider, 'fanartTv');
});

test('an album cover comes from Fanart.tv when Cover Art Archive fails', async () => {
  const { service } = createFallbackFixture({
    coverArtArchiveClient: { fetchFrontImage: failing('coverartarchive_unavailable') },
    fanartTvClient: { fetchAlbumImages: () => [{ imageType: 'albumcover', url: 'https://assets.fanart.tv/album.jpg' }] },
  });

  assert.equal((await service.resolveArtwork(albumRequest)).sourceProvider, 'fanartTv');
});

test('a failed picture service is still reported when no other service has the picture', async () => {
  for (const fetchArtistImages of [() => [], failing('fanarttv_unavailable')]) {
    const { asked, recordedFailures, service } = createFallbackFixture({
      theAudioDbClient: { fetchArtistImages: failing('theaudiodb_unavailable') },
      fanartTvClient: { fetchArtistImages },
    });

    await assert.rejects(service.resolveArtwork(artistRequest), { code: 'theaudiodb_unavailable' });
    assert.deepEqual(asked, ['theAudioDbClient', 'fanartTvClient']);
    // Remembering this as "no picture" would hide the artist's picture for hours after the service is back.
    assert.deepEqual(recordedFailures, []);
  }
});

test('an album shows its saved cover when the picture services fail', async () => {
  const askedFor = [];
  const { recordedFailures, service } = createFallbackFixture({
    coverArtArchiveClient: { fetchFrontImage: failing('coverartarchive_unavailable') },
    findSavedAlbumCover: async ({ ownerId, ownerType }) => {
      askedFor.push([ownerType, ownerId]);
      return ownerId === albumRequest.ownerId ? { artworkAssetId: 'saved-1', sourceProvider: 'embedded' } : null;
    },
  });

  assert.deepEqual(await service.resolveArtwork(albumRequest), {
    assetId: 'saved-1', cached: true, dominantColor: null, fromLibrary: true, sourceProvider: 'embedded',
    url: '/api/v1/artwork/assets/saved-1/file',
  });
  assert.deepEqual(askedFor, [['musicbrainz_release_group', 'album-1']]);
  assert.deepEqual(recordedFailures, []);
  await assert.rejects(service.resolveArtwork({ ...albumRequest, ownerId: 'album-2' }), { code: 'coverartarchive_unavailable' });
});

test('only an album cover is looked for among the saved covers', async () => {
  const { service } = createFallbackFixture({
    theAudioDbClient: { fetchArtistImages: () => [] },
    findSavedAlbumCover: async () => { throw new Error('should not be asked'); },
  });

  assert.equal((await service.resolveArtwork(artistRequest)).url, null);
  assert.equal((await service.resolveArtwork({ ...albumRequest, artworkRole: 'back_cover' })).url, null);
});

test('a failure while saving a picture stops the lookup instead of asking the next service', async () => {
  const { asked, service } = createFallbackFixture({
    theAudioDbClient: { fetchArtistImages: artistThumb('https://www.theaudiodb.com/thumb.jpg') },
    fanartTvClient: { fetchArtistImages: artistThumb('https://assets.fanart.tv/thumb.jpg') },
    ingestArtworkBuffer: failing('ENOSPC'),
  });

  await assert.rejects(service.resolveArtwork(artistRequest), { code: 'ENOSPC' });
  assert.deepEqual(asked, ['theAudioDbClient']);
});

test('resolveArtwork skips CAA when quota is exceeded', async () => {
  const quotaService = {
    isQuotaExceeded: async (provider) => provider === 'coverArtArchive',
    incrementQuota: async () => {},
  };
  let caaCalled = false;

  const fetchService = createArtworkFetchService({
    artworkPolicyService: {
      getArtworkRuntimePolicy: async () => ({ fetch: { enabled: true } }),
    },
    artworkQuotaService: quotaService,
    coverArtArchiveClient: {
      fetchFrontImage: async () => { caaCalled = true; return null; },
    },
    listArtworkAssignmentsFn: async () => [],
  });

  const result = await fetchService.resolveArtwork({
    ownerId: 'mbid-1',
    ownerType: 'musicbrainz_release',
    artworkRole: 'cover_front',
  });

  assert.equal(caaCalled, false);
  assert.equal(result.url, null);
  assert.equal(result.quotaExceeded, true);
});

test('resolveArtwork increments quota after successful CAA fetch', async (t) => {
  const incrementFn = t.mock.fn(async () => 1);
  const fakeAsset = { id: 'asset-1', dominantChroma: null, dominantHue: null, dominantLightness: null };

  const fetchService = createArtworkFetchService({
    artworkPolicyService: {
      getArtworkRuntimePolicy: async () => ({ fetch: { enabled: true } }),
    },
    artworkQuotaService: {
      isQuotaExceeded: async () => false,
      incrementQuota: incrementFn,
    },
    coverArtArchiveClient: {
      fetchFrontImage: async () => ({ buffer: Buffer.from([0xFF]), sourceUrl: 'https://example.com/img.jpg' }),
    },
    artworkIngestionService: {
      ingestArtworkBuffer: async () => ({ asset: fakeAsset }),
    },
    artworkAssignmentService: {
      assignPreferredArtwork: async () => ({}),
    },
    listArtworkAssignmentsFn: async () => [],
  });

  await fetchService.resolveArtwork({
    ownerId: 'mbid-1',
    ownerType: 'musicbrainz_release',
    artworkRole: 'cover_front',
  });

  assert.equal(incrementFn.mock.callCount(), 1);
  assert.equal(incrementFn.mock.calls[0].arguments[0], 'coverArtArchive');
});

test('resolveArtwork increments Fanart.tv quota after successful fetch', async (t) => {
  const incrementFn = t.mock.fn(async () => 1);
  const fakeAsset = { id: 'asset-2', dominantChroma: null, dominantHue: null, dominantLightness: null };

  const fetchService = createArtworkFetchService({
    artworkPolicyService: {
      getArtworkRuntimePolicy: async () => ({ fetch: { enabled: true } }),
    },
    artworkQuotaService: {
      isQuotaExceeded: async () => false,
      incrementQuota: incrementFn,
    },
    fanartTvClient: {
      fetchArtistImages: async () => [
        { imageType: 'artistthumb', url: 'https://fanart.tv/thumb.jpg', id: '10', likes: 5 },
      ],
    },
    artworkIngestionService: {
      ingestArtworkBuffer: async () => ({ asset: fakeAsset }),
    },
    artworkAssignmentService: {
      assignPreferredArtwork: async () => ({}),
    },
    downloadImageFn: async () => Buffer.from([0xFF]),
    listArtworkAssignmentsFn: async () => [],
  });

  await fetchService.resolveArtwork({
    ownerId: 'artist-1',
    ownerType: 'musicbrainz_artist',
    artworkRole: 'artist_thumbnail',
  });

  assert.equal(incrementFn.mock.callCount(), 1);
  assert.equal(incrementFn.mock.calls[0].arguments[0], 'fanartTv');
});

test('resolveArtwork does not increment quota when cached', async (t) => {
  const incrementFn = t.mock.fn(async () => {});

  const fetchService = createArtworkFetchService({
    artworkPolicyService: {
      getArtworkRuntimePolicy: async () => ({ fetch: { enabled: true } }),
    },
    artworkQuotaService: {
      isQuotaExceeded: async () => false,
      incrementQuota: incrementFn,
    },
    listArtworkAssignmentsFn: async () => [
      { artworkAssetId: 'cached-1', artworkRole: 'cover_front', isPreferred: true, sourceProvider: 'coverArtArchive' },
    ],
  });

  await fetchService.resolveArtwork({
    ownerId: 'mbid-1',
    ownerType: 'musicbrainz_release',
    artworkRole: 'cover_front',
  });

  assert.equal(incrementFn.mock.callCount(), 0);
});

test('resolveArtwork with refresh=true skips cached assignment', async () => {
  const fetchService = createArtworkFetchService({
    artworkPolicyService: {
      getArtworkRuntimePolicy: async () => ({ fetch: { enabled: true } }),
    },
    coverArtArchiveClient: {
      fetchFrontImage: async () => null,
    },
    listArtworkAssignmentsFn: async () => [
      {
        artworkAssetId: 'cached-asset',
        artworkRole: 'cover_front',
        isPreferred: true,
        sourceProvider: 'coverArtArchive',
      },
    ],
  });

  const result = await fetchService.resolveArtwork({
    ownerId: 'mbid-1',
    ownerType: 'musicbrainz_release',
    artworkRole: 'cover_front',
    refresh: true,
  });

  assert.equal(result.cached, false);
  assert.equal(result.url, null);
});

test('resolveArtwork with refresh=false returns cached assignment', async () => {
  const fetchService = createArtworkFetchService({
    artworkPolicyService: {
      getArtworkRuntimePolicy: async () => ({ fetch: { enabled: true } }),
    },
    coverArtArchiveClient: {
      fetchFrontImage: async () => null,
    },
    listArtworkAssignmentsFn: async () => [
      {
        artworkAssetId: 'cached-asset',
        artworkRole: 'cover_front',
        isPreferred: true,
        sourceProvider: 'coverArtArchive',
      },
    ],
  });

  const result = await fetchService.resolveArtwork({
    ownerId: 'mbid-1',
    ownerType: 'musicbrainz_release',
    artworkRole: 'cover_front',
    refresh: false,
  });

  assert.equal(result.cached, true);
  assert.equal(result.url, '/api/v1/artwork/assets/cached-asset/file');
});

test('resolveArtwork respects tracked retry backoff for non-refresh fetches', async () => {
  let coverArtCalled = false;
  const fetchService = createArtworkFetchService({
    artworkPolicyService: {
      getArtworkRuntimePolicy: async () => ({ fetch: { enabled: true } }),
    },
    artworkFetchBackoffService: {
      clearFailure: async () => {},
      recordFailure: async () => { throw new Error('should not record during an active backoff window'); },
      shouldBackoff: async () => ({
        active: true,
        retryAfterAt: '2026-05-15T16:00:00.000Z',
      }),
    },
    coverArtArchiveClient: {
      fetchFrontImage: async () => {
        coverArtCalled = true;
        return null;
      },
    },
    listArtworkAssignmentsFn: async () => [],
  });

  const result = await fetchService.resolveArtwork({
    ownerId: 'artist-1',
    ownerType: 'musicbrainz_release_group',
    artworkRole: 'cover_front',
  });

  assert.equal(coverArtCalled, false);
  assert.equal(result.retryBackoffActive, true);
  assert.equal(result.retryAfterAt, '2026-05-15T16:00:00.000Z');
});

test('resolveArtwork refresh=true bypasses tracked retry backoff', async () => {
  let coverArtCalled = false;
  const fetchService = createArtworkFetchService({
    artworkPolicyService: {
      getArtworkRuntimePolicy: async () => ({ fetch: { enabled: true } }),
    },
    artworkFetchBackoffService: {
      clearFailure: async () => {},
      recordFailure: async () => ({ nextRetryAt: '2026-05-15T18:00:00.000Z' }),
      shouldBackoff: async () => ({
        active: true,
        retryAfterAt: '2026-05-15T16:00:00.000Z',
      }),
    },
    coverArtArchiveClient: {
      fetchFrontImage: async () => {
        coverArtCalled = true;
        return null;
      },
    },
    listArtworkAssignmentsFn: async () => [],
  });

  await fetchService.resolveArtwork({
    ownerId: 'artist-1',
    ownerType: 'musicbrainz_release_group',
    artworkRole: 'cover_front',
    refresh: true,
  });

  assert.equal(coverArtCalled, true);
});

test('resolveArtworkBatch forwards refresh=true to resolveArtwork', async () => {
  const fetchService = createArtworkFetchService({
    artworkPolicyService: {
      getArtworkRuntimePolicy: async () => ({ fetch: { enabled: true } }),
    },
    coverArtArchiveClient: {
      fetchFrontImage: async () => null,
    },
    listArtworkAssignmentsFn: async () => [
      { artworkAssetId: 'cached-1', artworkRole: 'cover_front', isPreferred: true, sourceProvider: 'coverArtArchive' },
    ],
  });

  const results = await fetchService.resolveArtworkBatch([
    { ownerType: 'musicbrainz_release', ownerId: 'mbid-refresh', artworkRole: 'cover_front', refresh: true },
    { ownerType: 'musicbrainz_release', ownerId: 'mbid-norefresh', artworkRole: 'cover_front', refresh: false },
  ]);

  assert.equal(results['musicbrainz_release:mbid-refresh:cover_front'].cached, false);
  assert.equal(results['musicbrainz_release:mbid-refresh:cover_front'].url, null);
  assert.equal(results['musicbrainz_release:mbid-norefresh:cover_front'].cached, true);
  assert.equal(results['musicbrainz_release:mbid-norefresh:cover_front'].url, '/api/v1/artwork/assets/cached-1/file');
});

test('resolveArtwork with refresh=true removes stale assignments after successful CAA fetch', async (t) => {
  const fakeAsset = { id: 'new-asset', dominantChroma: null, dominantHue: null, dominantLightness: null };
  const removeStaleFn = t.mock.fn(async () => ({ removedCount: 1 }));
  const assignFn = t.mock.fn(async () => ({}));

  const fetchService = createArtworkFetchService({
    artworkPolicyService: {
      getArtworkRuntimePolicy: async () => ({ fetch: { enabled: true } }),
    },
    coverArtArchiveClient: {
      fetchFrontImage: async () => ({ buffer: Buffer.from([0xFF]), sourceUrl: 'https://example.com/img.jpg' }),
    },
    artworkIngestionService: {
      ingestArtworkBuffer: async () => ({ asset: fakeAsset }),
    },
    artworkAssignmentService: {
      assignPreferredArtwork: assignFn,
      removeStaleAssignments: removeStaleFn,
    },
    listArtworkAssignmentsFn: async () => [],
  });

  await fetchService.resolveArtwork({
    ownerId: 'mbid-1',
    ownerType: 'musicbrainz_release',
    artworkRole: 'cover_front',
    refresh: true,
  });

  assert.equal(removeStaleFn.mock.callCount(), 1);
  assert.equal(removeStaleFn.mock.calls[0].arguments[0].artworkAssetId, 'new-asset');
  assert.equal(removeStaleFn.mock.calls[0].arguments[0].artworkRole, 'cover_front');
  assert.equal(removeStaleFn.mock.calls[0].arguments[0].ownerId, 'mbid-1');
  assert.equal(removeStaleFn.mock.calls[0].arguments[0].ownerType, 'musicbrainz_release');
});

test('resolveArtwork without refresh does not remove stale assignments', async (t) => {
  const fakeAsset = { id: 'new-asset', dominantChroma: null, dominantHue: null, dominantLightness: null };
  const removeStaleFn = t.mock.fn(async () => ({ removedCount: 0 }));
  const assignFn = t.mock.fn(async () => ({}));

  const fetchService = createArtworkFetchService({
    artworkPolicyService: {
      getArtworkRuntimePolicy: async () => ({ fetch: { enabled: true } }),
    },
    coverArtArchiveClient: {
      fetchFrontImage: async () => ({ buffer: Buffer.from([0xFF]), sourceUrl: 'https://example.com/img.jpg' }),
    },
    artworkIngestionService: {
      ingestArtworkBuffer: async () => ({ asset: fakeAsset }),
    },
    artworkAssignmentService: {
      assignPreferredArtwork: assignFn,
      removeStaleAssignments: removeStaleFn,
    },
    listArtworkAssignmentsFn: async () => [],
  });

  await fetchService.resolveArtwork({
    ownerId: 'mbid-1',
    ownerType: 'musicbrainz_release',
    artworkRole: 'cover_front',
    refresh: false,
  });

  assert.equal(removeStaleFn.mock.callCount(), 0);
});

test('resolveArtwork with refresh=true removes stale assignments after successful Fanart.tv fetch', async (t) => {
  const fakeAsset = { id: 'fanart-new', dominantChroma: null, dominantHue: null, dominantLightness: null };
  const removeStaleFn = t.mock.fn(async () => ({ removedCount: 2 }));
  const assignFn = t.mock.fn(async () => ({}));

  const fetchService = createArtworkFetchService({
    artworkPolicyService: {
      getArtworkRuntimePolicy: async () => ({ fetch: { enabled: true } }),
    },
    listArtworkAssignmentsFn: async () => [],
    fanartTvClient: {
      fetchArtistImages: async () => [
        { imageType: 'artistthumb', url: 'https://fanart.tv/thumb.jpg', id: '10', likes: 5 },
      ],
    },
    artworkIngestionService: {
      ingestArtworkBuffer: async () => ({ asset: fakeAsset }),
    },
    artworkAssignmentService: {
      assignPreferredArtwork: assignFn,
      removeStaleAssignments: removeStaleFn,
    },
    downloadImageFn: async () => Buffer.from([0xFF]),
  });

  await fetchService.resolveArtwork({
    ownerId: 'artist-1',
    ownerType: 'musicbrainz_artist',
    artworkRole: 'artist_thumbnail',
    refresh: true,
  });

  assert.equal(removeStaleFn.mock.callCount(), 1);
  assert.equal(removeStaleFn.mock.calls[0].arguments[0].artworkAssetId, 'fanart-new');
  assert.equal(removeStaleFn.mock.calls[0].arguments[0].artworkRole, 'artist_thumbnail');
});
