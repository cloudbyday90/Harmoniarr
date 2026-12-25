/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, suite, test } from 'node:test';
import { recordImportOperation } from '../../src/server/import-candidates/import-candidate-operation-repository.js';
import { createLibraryCatalogStore } from '../../src/server/library/library-catalog-store.js';
import { createLibraryFileMatchStore } from '../../src/server/library/library-file-match-store.js';
import { createLibraryImportedTrackService } from '../../src/server/library/library-imported-track-service.js';
import { applyPendingMigrations } from '../../src/server/migrations.js';
import { seedImportCandidateFixture } from '../../testing/integration/import-candidate-fixtures.js';
import { seedMetadataReleaseFixture } from '../../testing/integration/metadata-fixtures.js';
import { isSkippableIntegrationRuntimeError, toIntegrationRuntimeUnavailableReason } from '../../testing/integration/runtime-availability.js';
import { resolveIntegrationTestRuntimeConfig } from '../../testing/integration/runtime-config.js';
import { createPostgresIntegrationRuntime } from '../../testing/postgres-integration-runtime.js';

const config = resolveIntegrationTestRuntimeConfig();
const root = '/data/music';
const shuffled = ['03 Silverside.flac', '01 Foil.flac', '02 Montreal.flac'];
let runtime;
let unavailable;

suite('the library reads back what each file was imported as', () => {
  before(async () => {
    try { runtime = await createPostgresIntegrationRuntime({ config }); }
    catch (error) {
      if (!isSkippableIntegrationRuntimeError(error)) throw error;
      unavailable = toIntegrationRuntimeUnavailableReason(error);
    }
  }, { timeout: config.suiteSetupTimeoutMs });
  after(async () => { await runtime?.cleanup(); }, { timeout: config.suiteTeardownTimeoutMs });

  const scenario = (name, run) => test(name, { timeout: config.scenarioTimeoutMs }, async (t) => {
    if (unavailable) { t.skip(unavailable); return; }
    await runtime.runIsolatedDatabase(async ({ getPoolFn }) => {
      await applyPendingMigrations({ getPoolFn });
      const pool = getPoolFn();
      const album = await seedMetadataReleaseFixture({ queryable: pool, extraTrackTitles: ['Montreal', 'Silverside'] });
      const service = createLibraryImportedTrackService({ getPoolFn });
      await run({ album, getPoolFn, pool, resolve: service.resolveImportedTracks });
    });
  });

  async function importAlbum(c, { filenames = shuffled, folder = 'Amber', payload, finishedAt = '2026-12-01T10:00:00Z',
    status = 'applied', searchId = `search-${randomUUID()}` } = {}) {
    const candidate = await seedImportCandidateFixture({
      queryable: c.pool,
      candidateOverrides: {
        normalizedPayload: payload ?? { discoveryScope: { metadataReleaseId: c.album.metadataReleaseId } },
        sourceSearchId: searchId, status: 'applied',
      },
      files: filenames.map((filename) => ({ filename, extension: 'flac', isLocked: false, sizeBytes: 10 })),
    });
    const run = await c.pool.query("INSERT INTO operation_runs (operation_type, status, started_at) VALUES ('import_candidate_apply', 'completed', NOW()) RETURNING id");
    for (const [index, file] of candidate.files.entries()) {
      await recordImportOperation({ destinationPath: `${root}/${folder}/${file.filename}`, finishedAt, startedAt: finishedAt,
        importCandidateFileId: file.id, importCandidateId: candidate.id, operationRunId: run.rows[0].id, operationType: 'move',
        position: index + 1, sourcePath: `/staging/${file.filename}`, status, stepType: 'finalize' }, c.pool);
    }
    return candidate;
  }

  async function catalogue(c, { filenames = shuffled, folder = 'Amber' } = {}) {
    const result = await createLibraryCatalogStore({ getPoolFn: c.getPoolFn }).recordLibraryFiles({
      libraryRootPath: root,
      files: filenames.map((filename) => ({ canonicalPath: `${root}/${folder}/${filename}`, relativePath: `${folder}/${filename}`,
        filename, extension: '.flac', sizeBytes: 10, modifiedAt: '2026-12-01T10:00:00.000Z', fileState: 'observed' })),
    });
    return { libraryRootId: result.libraryRootId, fileIds: Object.fromEntries(result.files.map((file) => [file.filename, file.id])) };
  }

  const settle = (c, fileIds, metadataReleaseId) => createLibraryFileMatchStore({ getPoolFn: c.getPoolFn })
    .writeLibraryFileMatchBatch({ matches: Object.values(fileIds).map((libraryFileId) => ({ libraryFileId, metadataReleaseId,
      confidence: 'high', evidence: null, matchedBy: 'conventional_tags', matchStatus: 'matched' })) });

  scenario('each file is its own song, whatever order the files were listed in', async (c) => {
    const candidate = await importAlbum(c);
    const { fileIds, libraryRootId } = await catalogue(c);
    const imported = await c.resolve({ libraryRootId });
    const [foil, montreal, silverside] = c.album.metadataTrackIds;
    assert.deepEqual(Object.fromEntries([...imported].map(([id, track]) => [id, track.metadataTrackId])), {
      [fileIds['01 Foil.flac']]: foil, [fileIds['02 Montreal.flac']]: montreal, [fileIds['03 Silverside.flac']]: silverside,
    });
    assert.deepEqual(imported.get(fileIds['01 Foil.flac']), { importCandidateId: candidate.id,
      metadataReleaseId: c.album.metadataReleaseId, metadataTrackId: foil });
  });

  scenario('files already matched to the album are left alone until they change', async (c) => {
    await importAlbum(c);
    const { fileIds, libraryRootId } = await catalogue(c);
    await settle(c, fileIds, c.album.metadataReleaseId);
    assert.equal((await c.resolve({ libraryRootId })).size, 0);
    const changed = fileIds['02 Montreal.flac'];
    assert.deepEqual([...(await c.resolve({ libraryRootId, changedFileIds: [changed] })).keys()], [changed]);
    const otherEdition = await seedMetadataReleaseFixture({ queryable: c.pool });
    await settle(c, fileIds, otherEdition.metadataReleaseId);
    assert.equal((await c.resolve({ libraryRootId })).size, 3);
  });

  scenario('deleted files, failed imports and albums with another number of songs are not claimed', async (c) => {
    await importAlbum(c);
    const { libraryRootId } = await catalogue(c);
    await c.pool.query('UPDATE library_files SET deleted_at = NOW()');
    assert.equal((await c.resolve({ libraryRootId })).size, 0);

    await importAlbum(c, { folder: 'Failed', status: 'failed' });
    await catalogue(c, { folder: 'Failed' });
    await importAlbum(c, { folder: 'Short', filenames: shuffled.slice(1) });
    await catalogue(c, { folder: 'Short', filenames: shuffled.slice(1) });
    assert.equal((await c.resolve({ libraryRootId })).size, 0);
  });

  scenario('the latest import of a path counts, and its album can come from the request or the search', async (c) => {
    const other = await seedMetadataReleaseFixture({ queryable: c.pool, extraTrackTitles: ['Montreal', 'Silverside'] });
    await importAlbum(c, { finishedAt: '2026-12-01T10:00:00Z',
      payload: { requestOwnership: { metadataReleaseId: other.metadataReleaseId } } });
    const { libraryRootId } = await catalogue(c);
    const releases = async () => [...new Set([...(await c.resolve({ libraryRootId })).values()].map((track) => track.metadataReleaseId))];
    assert.deepEqual(await releases(), [other.metadataReleaseId]);

    await c.pool.query(`INSERT INTO library_discovery_requests (metadata_artist_id, metadata_release_group_id, metadata_release_id,
      wanted_status, search_mode, request_status, evidence) VALUES ($1, $2, $3, 'missing', 'automatic', 'ready', $4::jsonb)`,
    [c.album.metadataArtistId, c.album.metadataReleaseGroupId, c.album.metadataReleaseId, JSON.stringify({ lastSearchId: 'search-later' })]);
    await importAlbum(c, { finishedAt: '2026-12-02T10:00:00Z', payload: {}, searchId: 'search-later' });
    assert.deepEqual(await releases(), [c.album.metadataReleaseId]);
  });
});
