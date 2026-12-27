/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * Licensed under GPL-3.0-or-later. See LICENSE.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, parse, sep } from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import { createApp } from '../../src/server/app.js';
import { createArtworkAssignmentService } from '../../src/server/artwork/artwork-assignment-service.js';
import { createArtworkModule } from '../../src/server/artwork/artwork-module.js';
import { createArtworkPolicyService } from '../../src/server/artwork/artwork-policy-service.js';
import { upsertArtworkAsset } from '../../src/server/artwork/artwork-repository.js';
import { createArtworkSavedCoverStore } from '../../src/server/artwork/artwork-saved-cover-store.js';
import { getPool } from '../../src/server/database.js';
import { createLibraryFileMatchStore } from '../../src/server/library/library-file-match-store.js';
import { createOperationQueueStore } from '../../src/server/operation-queue-store.js';
import { withIntegrationApp } from '../../testing/integration/app-runtime.js';
import { bootstrapAdminSession } from '../../testing/integration/auth-helpers.js';
import { flacWithCover } from '../../testing/integration/flac-cover-fixture.js';
import { seedMetadataReleaseFixture } from '../../testing/integration/metadata-fixtures.js';
import { resolveIntegrationTestRuntimeConfig } from '../../testing/integration/runtime-config.js';

const config = resolveIntegrationTestRuntimeConfig();
const sourcePriorities = { embedded: 0, sidecar: 10 };

async function createAlbum(releaseTitle) {
  const { metadataReleaseGroupId, metadataReleaseId } = await seedMetadataReleaseFixture({ queryable: getPool(), releaseTitle });
  const { rows: [ids] } = await getPool().query(`
    SELECT albums.musicbrainz_release_group_id AS album_mbid, editions.musicbrainz_release_id AS edition_mbid
    FROM metadata_releases editions JOIN metadata_release_groups albums ON albums.id = editions.metadata_release_group_id
    WHERE editions.id = $1`, [metadataReleaseId]);
  return { editionMbid: ids.edition_mbid, mbid: ids.album_mbid, metadataReleaseGroupId, metadataReleaseId };
}

async function createEdition(album) {
  const { rows: [edition] } = await getPool().query(`
    INSERT INTO metadata_releases (metadata_release_group_id, source_provider, source_release_id, musicbrainz_release_id, title)
    VALUES ($1, 'musicbrainz', $2, $3, 'Other edition') RETURNING id, musicbrainz_release_id`,
  [album.metadataReleaseGroupId, `release-${randomUUID()}`, randomUUID()]);
  return { ...album, editionMbid: edition.musicbrainz_release_id, metadataReleaseId: edition.id };
}

async function createPicture(sourceProvider = 'embedded') {
  const sha256 = randomUUID();
  return upsertArtworkAsset({
    fileSizeBytes: 1, mimeType: 'image/png', relativePath: `extracted/${sha256}.png`, sha256, sourceProvider,
    storageClass: 'extracted_embedded', storageNamespace: 'artwork',
  });
}

/** A song as a library scan leaves it: the file, the album it was recognised as, and the covers saved for it. */
async function addSong(album, covers, { matchStatus = 'matched', picturesInside = 0, removed = false } = {}) {
  const pool = getPool();
  const { rows: [root] } = await pool.query(`
    INSERT INTO library_roots (name, path, canonical_path) VALUES ('Music', '/music', '/music')
    ON CONFLICT (canonical_path) DO UPDATE SET name = EXCLUDED.name RETURNING id`);
  const filename = `${randomUUID()}.flac`;
  const { rows: [file] } = await pool.query(`
    INSERT INTO library_files (library_root_id, canonical_path, relative_path, filename, extension, size_bytes, deleted_at)
    VALUES ($1, $2, $3, $3, '.flac', 1, CASE WHEN $4 THEN NOW() END) RETURNING id`,
  [root.id, `/music/${filename}`, filename, removed]);
  await pool.query(`
    INSERT INTO file_tag_snapshots (library_file_id, extractor, status, embedded_artwork_count)
    VALUES ($1, 'fixture', 'extracted', $2)`, [file.id, picturesInside]);
  await createLibraryFileMatchStore().writeLibraryFileMatch({
    confidence: 'high', libraryFileId: file.id, matchStatus, matchedBy: 'fixture',
    metadataReleaseGroupId: album.metadataReleaseGroupId, metadataReleaseId: album.metadataReleaseId,
  });
  for (const [sourceProvider, picture] of Object.entries(covers)) {
    await createArtworkAssignmentService().reconcilePreferredArtwork({
      artworkAssetId: picture.id, artworkRole: 'front_cover', ownerId: file.id, ownerType: 'library_file',
      priority: sourcePriorities[sourceProvider], sourceProvider,
    });
  }
  return { fileId: file.id, libraryRootId: root.id };
}

test('an album without an online cover shows the cover saved from its own songs', {
  timeout: config.scenarioTimeoutMs,
}, async () => {
  const onlineCovers = new Map();
  const askedOnline = [];

  await withIntegrationApp({
    config,
    createAppFn: (options) => createApp({
      ...options,
      createArtworkModule: (artworkOptions) => createArtworkModule({
        ...artworkOptions,
        artworkIngestionService: { ingestArtworkBuffer: async ({ buffer }) => ({ asset: buffer }) },
        coverArtArchiveClient: {
          fetchFrontImage: async ({ mbid }) => {
            askedOnline.push(mbid);
            return onlineCovers.has(mbid) ? { buffer: onlineCovers.get(mbid), sourceUrl: 'https://coverartarchive.org/front' } : null;
          },
        },
        fanartTvClient: { fetchAlbumImages: async () => [], fetchArtistImages: async () => [] },
        theAudioDbClient: { fetchArtistImages: async () => [] },
      }),
    }),
    async run({ client }) {
      assert.equal((await bootstrapAdminSession(client)).response.status, 201);

      async function coverOf(ownerType, ownerId) {
        const { payload, response } = await client.requestJson('/api/v1/artwork/resolve-batch', {
          json: { requests: [{ artworkRole: 'cover_front', ownerId, ownerType }] }, method: 'POST',
        });
        assert.equal(response.status, 200);
        const { assetId, fromLibrary = false, url } = payload.resolved[`${ownerType}:${ownerId}:cover_front`];
        assert.equal(url, assetId && `/api/v1/artwork/assets/${assetId}/file`);
        return { assetId, fromLibrary };
      }
      const albumCover = (album) => coverOf('musicbrainz_release_group', album.mbid);
      const editionCover = (album) => coverOf('musicbrainz_release', album.editionMbid);
      const saved = (picture) => ({ assetId: picture.id, fromLibrary: true });
      const nothing = { assetId: null, fromLibrary: false };

      // The cover most of the album's songs share wins over one song's odd picture.
      const mostSongs = await createAlbum('Most songs');
      const shared = await createPicture();
      await addSong(mostSongs, { embedded: await createPicture() });
      await addSong(mostSongs, { embedded: shared });
      await addSong(mostSongs, { embedded: shared });
      assert.deepEqual(await albumCover(mostSongs), saved(shared));
      // The online services are asked first, and not again straight away once they had nothing.
      assert.deepEqual(askedOnline, [mostSongs.mbid]);
      assert.deepEqual(await albumCover(mostSongs), saved(shared));
      assert.deepEqual(askedOnline, [mostSongs.mbid]);

      // One picture for each song says less about the album than the picture in its folder.
      const songPictures = await createAlbum('Song pictures');
      const folderPicture = await createPicture('sidecar');
      await addSong(songPictures, { embedded: await createPicture(), sidecar: folderPicture });
      await addSong(songPictures, { embedded: await createPicture(), sidecar: folderPicture });
      assert.deepEqual(await albumCover(songPictures), saved(folderPicture));

      // When every song agrees on both, the picture inside the files wins, as it does for a single file.
      const both = await createAlbum('Both');
      const inside = await createPicture();
      const beside = await createPicture('sidecar');
      await addSong(both, { embedded: inside, sidecar: beside });
      await addSong(both, { embedded: inside, sidecar: beside });
      assert.deepEqual(await albumCover(both), saved(inside));

      // Songs that are gone, or that were not recognised as this album, have no say.
      const goneOrUnsure = await createAlbum('Gone or unsure');
      await addSong(goneOrUnsure, { embedded: await createPicture() }, { removed: true });
      await addSong(goneOrUnsure, { embedded: await createPicture() }, { matchStatus: 'ambiguous' });
      assert.deepEqual(await albumCover(goneOrUnsure), nothing);

      // An edition shows its own cover, and borrows the album's when it has no songs here.
      const album = await createAlbum('Editions');
      const [deluxe, missing] = [await createEdition(album), await createEdition(album)];
      const albumPicture = await createPicture();
      const deluxePicture = await createPicture();
      await addSong(album, { embedded: albumPicture });
      await addSong(album, { embedded: albumPicture });
      await addSong(deluxe, { embedded: deluxePicture });
      assert.deepEqual(await albumCover(album), saved(albumPicture));
      assert.deepEqual(await editionCover(deluxe), saved(deluxePicture));
      assert.deepEqual(await editionCover(missing), saved(albumPicture));

      // An online cover still wins.
      const online = await createAlbum('Online');
      onlineCovers.set(online.mbid, await createPicture('coverArtArchive'));
      await addSong(online, { embedded: await createPicture() });
      assert.deepEqual(await albumCover(online), { assetId: onlineCovers.get(online.mbid).id, fromLibrary: false });

      // Without downloads, covers that were downloaded before stay and the rest come from the library.
      const settings = await client.requestJson('/api/v1/settings', { json: { artwork: { fetchEnabled: false } }, method: 'PUT' });
      assert.equal(settings.response.status, 200);
      askedOnline.length = 0;
      const offline = await createAlbum('Offline');
      const offlinePicture = await createPicture();
      await addSong(offline, { embedded: offlinePicture });
      assert.deepEqual(await albumCover(online), { assetId: onlineCovers.get(online.mbid).id, fromLibrary: false });
      assert.deepEqual(await albumCover(offline), saved(offlinePicture));
      assert.deepEqual(askedOnline, []);
    },
  });
});

test('a scan reads one song again from each album that has pictures inside its files but no saved cover', {
  timeout: config.scenarioTimeoutMs,
}, async () => {
  await withIntegrationApp({
    config,
    async run() {
      const picturesInside = 1;
      const neverSaved = await createAlbum('Never saved');
      const readAgain = [
        await addSong(neverSaved, {}, { picturesInside }),
        await addSong(neverSaved, {}, { picturesInside }),
      ].map(({ fileId }) => fileId);

      // The song whose cover was saved is gone, so the album needs one from a song that is still here.
      const coverGone = await createAlbum('Cover gone');
      await addSong(coverGone, { embedded: await createPicture() }, { picturesInside, removed: true });
      const { fileId: stillHere, libraryRootId } = await addSong(coverGone, {}, { picturesInside });

      const saved = await createAlbum('Saved');
      await addSong(saved, { sidecar: await createPicture('sidecar') }, { picturesInside });
      await addSong(saved, {}, { picturesInside });
      await addSong(await createAlbum('No pictures'), {});
      await addSong(await createAlbum('Unsure'), {}, { matchStatus: 'ambiguous', picturesInside });

      const listed = (await createArtworkSavedCoverStore().listSongsOfAlbumsWithoutCover({ libraryRootId })).map(({ id }) => id);
      assert.equal(listed.length, 2);
      assert.ok(listed.includes(stillHere));
      assert.equal(readAgain.filter((fileId) => listed.includes(fileId)).length, 1);
    },
  });
});

test('scanned albums without an online cover show the pictures from their files and folders', {
  timeout: config.scenarioTimeoutMs,
}, async () => {
  let application;
  let appDataPath;

  await withIntegrationApp({
    config,
    createAppFn: (options) => {
      application = createApp({
        ...options,
        createArtworkModule: (artworkOptions) => createArtworkModule({
          ...artworkOptions,
          artworkPolicyService: {
            getArtworkRuntimePolicy: () => createArtworkPolicyService({
              appDataPath, settingsService: artworkOptions.settingsService,
            }).getArtworkRuntimePolicy(),
          },
          coverArtArchiveClient: { fetchFrontImage: async () => null },
          fanartTvClient: { fetchAlbumImages: async () => [] },
        }),
      });
      return application;
    },
    async run({ baseUrl, client, workspaceDir }) {
      // The container path the app expects: absolute, with forward slashes and no drive.
      appDataPath = `/${workspaceDir.slice(parse(workspaceDir).root.length).split(sep).join('/')}/app-data`;
      assert.equal((await bootstrapAdminSession(client)).response.status, 201);
      const { libraryScanRunStore, libraryScanWorker } = application.libraryModule;
      const libraryRoot = join(workspaceDir, 'music');
      const png = (background) => sharp({ create: { background, channels: 3, height: 12, width: 12 } }).png().toBuffer();

      async function addAlbumFolder(title, tags) {
        const album = await createAlbum(title);
        const folder = join(libraryRoot, 'Autechre', title);
        await mkdir(folder, { recursive: true });
        return { album, folder, tags: { ALBUM: title, ALBUMARTIST: 'Autechre', ARTIST: 'Autechre', MUSICBRAINZ_ALBUMID: album.editionMbid, TITLE: 'Foil', TRACKNUMBER: '1', ...tags } };
      }
      async function scanWith(artwork) {
        assert.equal((await client.requestJson('/api/v1/settings', { json: { artwork }, method: 'PUT' })).response.status, 200);
        const run = await libraryScanRunStore.createOperationRun({ libraryRoot });
        assert.equal((await createOperationQueueStore().claimNextRunnableRun({ operationTypes: ['library_scan'] })).id, run.id);
        await (await libraryScanWorker.startWorkerRun({ libraryRoot, runId: run.id })).completion;
        const finished = await libraryScanRunStore.getRunById(run.id);
        assert.equal(finished.status, 'completed', finished.errorMessage);
      }
      /** Where the album's cover came from, and the color of the picture a browser gets. */
      async function coverOf({ album }) {
        const { payload } = await client.requestJson(`/api/v1/artwork/resolve?owner_type=musicbrainz_release_group&owner_id=${album.mbid}`);
        if (!payload.url) return null;
        const picture = await fetch(`${baseUrl}${payload.url}`, { headers: { cookie: client.getCookieHeader() } });
        assert.equal(picture.status, 200);
        const pixels = await sharp(Buffer.from(await picture.arrayBuffer())).removeAlpha().raw().toBuffer();
        return [payload.sourceProvider, pixels.subarray(0, 3).toString('hex')];
      }

      const inside = await addAlbumFolder('Inside');
      await writeFile(join(inside.folder, '01 - Foil.flac'), flacWithCover(await png('#c2410c'), inside.tags));
      const beside = await addAlbumFolder('Beside');
      await writeFile(join(beside.folder, '01 - Foil.flac'), flacWithCover(null, beside.tags));
      await writeFile(join(beside.folder, 'cover.png'), await png('#0f766e'));

      await scanWith({ captureEmbedded: false, captureFolderArtwork: true });
      assert.equal(await coverOf(inside), null);
      assert.deepEqual(await coverOf(beside), ['sidecar', '0f766e']);

      // Its files have not changed since, but the album still has no cover.
      await scanWith({ captureEmbedded: true, captureFolderArtwork: true });
      assert.deepEqual(await coverOf(inside), ['embedded', 'c2410c']);

      const added = await addAlbumFolder('Added');
      await writeFile(join(added.folder, '01 - Foil.flac'), flacWithCover(await png('#4338ca'), added.tags));
      await scanWith({ captureEmbedded: true, captureFolderArtwork: true });
      assert.deepEqual(await coverOf(added), ['embedded', '4338ca']);
    },
  });
});
