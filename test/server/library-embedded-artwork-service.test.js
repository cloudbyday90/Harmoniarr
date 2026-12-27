import assert from 'node:assert/strict';
import test from 'node:test';
import { createLibraryEmbeddedArtworkService } from '../../src/server/library/library-embedded-artwork-service.js';
import { assertArtworkBuffer } from '../../src/server/artwork/artwork-image-content-policy.js';

test('captureEmbeddedArtwork ingests the selected embedded cover and assigns it to the library file', async (t) => {
  const artworkAssignmentService = {
    reconcilePreferredArtwork: t.mock.fn(async () => ({
      assignment: { id: 'assignment-1' },
      promotedToPreferred: true,
    })),
  };
  const artworkIngestionService = {
    ingestArtworkBuffer: t.mock.fn(async () => ({
      absolutePath: '/app/data/artwork/extracted/example.jpg',
      asset: { id: 'asset-1', relativePath: 'extracted/example.jpg' },
      stored: true,
    })),
  };
  const libraryEmbeddedArtworkService = createLibraryEmbeddedArtworkService({
    artworkAssignmentService,
    artworkIngestionService,
    loadSettingsFn: async () => ({ artwork: { captureEmbedded: true } }),
    selectEmbeddedCover: (pictures) => pictures[1],
  });

  const result = await libraryEmbeddedArtworkService.captureEmbeddedArtwork({
    libraryFileId: 'file-1',
    metadata: {
      common: {
        picture: [
          { data: Buffer.from('small'), format: 'image/png', type: 'Leaflet' },
          { data: Buffer.from('cover'), description: 'Front cover', format: 'image/jpeg', type: 'Cover (front)' },
        ],
      },
    },
  });

  assert.equal(artworkIngestionService.ingestArtworkBuffer.mock.callCount(), 1);
  assert.deepEqual(artworkIngestionService.ingestArtworkBuffer.mock.calls[0].arguments[0], {
    buffer: Buffer.from('cover'),
    sourceProvider: 'embedded',
    storageClass: 'extracted_embedded',
  });
  assert.deepEqual(artworkAssignmentService.reconcilePreferredArtwork.mock.calls[0].arguments[0], {
    artworkAssetId: 'asset-1',
    artworkRole: 'front_cover',
    ownerId: 'file-1',
    ownerType: 'library_file',
    priority: 0,
    sourceProvider: 'embedded',
    sourceReference: 'Cover (front)',
  });
  assert.equal(result.assignment.id, 'assignment-1');
});

test('captureEmbeddedArtwork returns null when no embedded pictures are available', async () => {
  const clearArtworkSource = test.mock.fn(async () => ({ clearedCount: 1, promotedArtworkAssetId: 'asset-sidecar-1' }));
  const libraryEmbeddedArtworkService = createLibraryEmbeddedArtworkService({
    artworkAssignmentService: {
      assignPreferredArtwork: async () => {
        throw new Error('should not assign');
      },
      clearArtworkSource,
    },
    artworkIngestionService: {
      ingestArtworkBuffer: async () => {
        throw new Error('should not ingest');
      },
    },
  });

  assert.equal(await libraryEmbeddedArtworkService.captureEmbeddedArtwork({
    libraryFileId: 'file-1',
    metadata: { common: { picture: [] } },
  }), null);
  assert.deepEqual(clearArtworkSource.mock.calls[0].arguments[0], {
    artworkRole: 'front_cover',
    ownerId: 'file-1',
    ownerType: 'library_file',
    sourceProvider: 'embedded',
  });
});
test('captureEmbeddedArtwork leaves the pictures inside audio files alone when that setting is off', async () => {
  const libraryEmbeddedArtworkService = createLibraryEmbeddedArtworkService({
    artworkAssignmentService: {
      clearArtworkSource: async () => assert.fail('must keep the picture that is already saved'),
      reconcilePreferredArtwork: async () => assert.fail('must not assign'),
    },
    artworkIngestionService: { ingestArtworkBuffer: async () => assert.fail('must not save') },
    loadSettingsFn: async () => ({ artwork: { captureEmbedded: false, captureFolderArtwork: true } }),
    selectEmbeddedCover: (pictures) => pictures[0],
  });

  assert.equal(await libraryEmbeddedArtworkService.captureEmbeddedArtwork({
    libraryFileId: 'file-1',
    metadata: { common: { picture: [{ data: Buffer.from('cover'), format: 'image/jpeg', type: 'Cover (front)' }] } },
  }), null);
});

test('a picture is saved as the kind of buffer the picture store accepts', async () => {
  const saved = [];
  const service = createLibraryEmbeddedArtworkService({
    artworkAssignmentService: { reconcilePreferredArtwork: async () => ({ assignment: {} }) },
    artworkIngestionService: {
      ingestArtworkBuffer: async ({ buffer }) => { assertArtworkBuffer(buffer); saved.push(buffer.toString()); return { asset: { id: 'asset-1' } }; },
    },
    loadSettingsFn: async () => ({ artwork: { captureEmbedded: true } }),
  });

  // The tag reader returns pictures as plain bytes.
  const data = new Uint8Array(Buffer.from('cover'));
  await service.captureEmbeddedArtwork({
    libraryFileId: 'file-1', metadata: { common: { picture: [{ data, format: 'image/jpeg', type: 'Cover (front)' }] } },
  });
  assert.deepEqual(saved, ['cover']);
});

function createMissingCoverFixture({ captureEmbedded = true, files = ['a', 'b', 'c'] } = {}) {
  const saved = [];
  const service = createLibraryEmbeddedArtworkService({
    artworkAssignmentService: { reconcilePreferredArtwork: async ({ ownerId }) => { saved.push(ownerId); return { assignment: {} }; } },
    artworkIngestionService: { ingestArtworkBuffer: async () => ({ asset: { id: 'asset-1' } }) },
    extractMetadata: async (path) => {
      if (path === '/music/b.flac') throw new Error('unreadable');
      return { common: { picture: [{ data: new Uint8Array([1]), format: 'image/png', type: 'Cover (front)' }] } };
    },
    listSongsOfAlbumsWithoutCover: async ({ libraryRootId }) => {
      assert.equal(libraryRootId, 'root-1');
      return files.map((name) => ({ canonicalPath: `/music/${name}.flac`, id: `file-${name}` }));
    },
    loadSettingsFn: async () => ({ artwork: { captureEmbedded } }),
  });
  return { saved, service };
}

test('albums without a saved cover get one, and an unreadable song does not stop the rest', async () => {
  const { saved, service } = createMissingCoverFixture();
  await service.captureMissingAlbumCovers({ libraryRootId: 'root-1' });
  assert.deepEqual(saved, ['file-a', 'file-c']);
});

test('no missing covers are saved while the setting is off, or after the scan is stopped', async () => {
  const off = createMissingCoverFixture({ captureEmbedded: false });
  await off.service.captureMissingAlbumCovers({ libraryRootId: 'root-1' });
  assert.deepEqual(off.saved, []);

  const stopped = createMissingCoverFixture();
  const stop = new Error('stopped');
  let asked = 0;
  await assert.rejects(stopped.service.captureMissingAlbumCovers({
    libraryRootId: 'root-1', beforeSong: async () => { asked += 1; if (asked > 1) throw stop; },
  }), stop);
  assert.deepEqual(stopped.saved, ['file-a']);
});
