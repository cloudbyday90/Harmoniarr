/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * Licensed under GPL-3.0-or-later. See LICENSE.
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../../src/server/app.js';
import { createArtworkModule } from '../../src/server/artwork/artwork-module.js';
import { createOperationQueueStore } from '../../src/server/operation-queue-store.js';
import { withIntegrationApp } from '../../testing/integration/app-runtime.js';
import { bootstrapAdminSession } from '../../testing/integration/auth-helpers.js';
import { resolveIntegrationTestRuntimeConfig } from '../../testing/integration/runtime-config.js';

const config = resolveIntegrationTestRuntimeConfig();

function uint32(value) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
}

function flacBlock({ body, last = false, type }) {
  const header = uint32(body.length);
  header[0] = type + (last ? 0x80 : 0);
  return Buffer.concat([header, body]);
}

/** The headers of a FLAC file: one second of 16-bit stereo at 44.1 kHz, with a front cover inside. */
function flacWithCover(cover) {
  const streamInfo = Buffer.concat([
    Buffer.from([0x10, 0x00, 0x10, 0x00, 0, 0, 0, 0, 0, 0, 0x0a, 0xc4, 0x42, 0xf0]), uint32(44_100), Buffer.alloc(16),
  ]);
  const mimeType = Buffer.from('image/png');
  const picture = Buffer.concat([
    uint32(3), uint32(mimeType.length), mimeType, uint32(0), uint32(1), uint32(1), uint32(24), uint32(0),
    uint32(cover.length), cover,
  ]);
  return Buffer.concat([
    Buffer.from('fLaC'), flacBlock({ body: streamInfo, type: 0 }), flacBlock({ body: picture, last: true, type: 6 }),
  ]);
}

test('a library scan saves covers from audio files and music folders only while each setting is on', {
  timeout: config.scenarioTimeoutMs,
}, async () => {
  let application;
  let savedPictures = [];
  const savePicture = async ({ sourceProvider }) => {
    savedPictures.push(sourceProvider);
    return { asset: { id: `asset-${savedPictures.length}` } };
  };

  await withIntegrationApp({
    config,
    createAppFn: (options) => {
      application = createApp({
        ...options,
        createArtworkModule: (artworkOptions) => ({
          ...createArtworkModule(artworkOptions),
          artworkAssignmentService: {
            clearArtworkSource: async () => ({}),
            reconcilePreferredArtwork: async () => ({ assignment: {}, promotedToPreferred: true }),
          },
          artworkIngestionService: { ingestArtworkBuffer: savePicture, ingestArtworkFile: savePicture },
        }),
      });
      return application;
    },
    async run({ client, workspaceDir }) {
      const { libraryScanRunStore, libraryScanWorker } = application.libraryModule;
      const queue = createOperationQueueStore();
      const libraryRoot = join(workspaceDir, 'music');
      const albumFolder = join(libraryRoot, 'Artist', 'Album');
      await mkdir(albumFolder, { recursive: true });
      await writeFile(join(albumFolder, 'cover.png'), 'folder cover');
      assert.equal((await bootstrapAdminSession(client)).response.status, 201);

      let scans = 0;
      async function scanWith(artwork) {
        const saved = await client.requestJson('/api/v1/settings', { json: { artwork }, method: 'PUT' });
        assert.equal(saved.response.status, 200);
        // A different size each time, so that the scan reads the file again.
        scans += 1;
        await writeFile(join(albumFolder, '01 - Song.flac'), flacWithCover(Buffer.alloc(scans, 'x')));

        savedPictures = [];
        const run = await libraryScanRunStore.createOperationRun({ libraryRoot });
        assert.equal((await queue.claimNextRunnableRun({ operationTypes: ['library_scan'] })).id, run.id);
        await (await libraryScanWorker.startWorkerRun({ libraryRoot, runId: run.id })).completion;
        const finished = await libraryScanRunStore.getRunById(run.id);
        assert.equal(finished.status, 'completed', finished.errorMessage);
        return savedPictures.sort();
      }

      assert.deepEqual(await scanWith({ captureEmbedded: true, captureFolderArtwork: true }), ['embedded', 'sidecar']);
      assert.deepEqual(await scanWith({ captureEmbedded: false, captureFolderArtwork: true }), ['sidecar']);
      assert.deepEqual(await scanWith({ captureEmbedded: true, captureFolderArtwork: false }), ['embedded']);
      assert.deepEqual(await scanWith({ captureEmbedded: false, captureFolderArtwork: false }), []);
    },
  });
});
