import assert from 'node:assert/strict';
import test from 'node:test';
import { createImportCandidatePreviewService } from '../../src/server/import-candidates/import-candidate-preview-service.js';

function createCandidate(overrides = {}) {
  return {
    id: 'candidate-1',
    username: 'source-user',
    folderPath: 'Autechre\\Amber',
    status: 'selected',
    fileCount: 1,
    files: [{
      id: 'file-1',
      filename: '01 Foil.flac',
      folderPath: 'Autechre\\Amber',
    }],
    ...overrides,
  };
}

function createSettings() {
  return {
    paths: {
      downloadMappings: [{
        slskdPrefix: '/downloads/completed',
        harmoniarrPrefix: '/data/downloads/completed',
      }],
      downloads: '/data/downloads',
      music: '/data/music',
      staging: '/data/staging',
      userMusicRoots: [],
    },
  };
}

test('createImportCandidatePreviewService builds read-only path and naming preview from explicit mapping settings', async () => {
  const service = createImportCandidatePreviewService({
    getImportCandidate: async () => createCandidate(),
    loadSettingsFn: async () => createSettings(),
  });

  const preview = await service.previewImportCandidate({ importCandidateId: 'candidate-1' });

  assert.equal(preview.source.resolutionStrategy, 'mapping_relative_candidate');
  assert.equal(preview.source.sourceFolderPath, '/downloads/completed/Autechre/Amber');
  assert.equal(preview.source.resolvedFolderPath, '/data/downloads/completed/Autechre/Amber');
  assert.equal(preview.staging.previewFolderPath, '/data/staging/import-candidates/candidate-1/Autechre/Amber');
  assert.equal(preview.library.previewFolderPath, '/data/music/Autechre/Amber');
  assert.equal(preview.naming.filePreviews[0].rawSourcePath, '/downloads/completed/Autechre/Amber/01 Foil.flac');
  assert.equal(preview.naming.filePreviews[0].sourcePath, '/data/downloads/completed/Autechre/Amber/01 Foil.flac');
  assert.equal(preview.naming.filePreviews[0].libraryPath, '/data/music/Autechre/Amber/01 Foil.flac');
  assert.equal(preview.validation.canPreview, true);
  assert.equal(preview.validation.warnings[0].code, 'naming_preview_mirrors_candidate');
});

test('createImportCandidatePreviewService blocks ambiguous relative candidates when multiple mappings exist', async () => {
  const service = createImportCandidatePreviewService({
    getImportCandidate: async () => createCandidate({
      folderPath: 'Autechre\\Amber',
    }),
    loadSettingsFn: async () => ({
      paths: {
        downloadMappings: [{
          slskdPrefix: '/downloads/completed',
          harmoniarrPrefix: '/data/downloads/completed',
        }, {
          slskdPrefix: '/downloads/alt-completed',
          harmoniarrPrefix: '/data/downloads/alt-completed',
        }],
        downloads: '/data/downloads',
        music: '/data/music',
        staging: '/data/staging',
      },
    }),
  });

  const preview = await service.previewImportCandidate({ importCandidateId: 'candidate-1' });

  assert.equal(preview.validation.canPreview, false);
  assert.equal(preview.validation.blockers[0].code, 'ambiguous_relative_candidate_path');
  assert.equal(preview.naming.filePreviews[0].sourcePath, null);
});

test('createImportCandidatePreviewService puts the album in the shared folder even when the user has a personal folder', async () => {
  for (const targetUser of [null, { id: 'user-1' }]) {
    const service = createImportCandidatePreviewService({
      getAppUserById: async () => ({ id: 'user-1', managedLibraryRelativeRoot: 'owned/alice' }),
      getImportCandidate: async () => createCandidate({
        normalizedPayload: { requestOwnership: { sourceRequestedForUserId: 'user-1', sourceType: 'media_request' } },
      }),
      loadSettingsFn: async () => ({
        paths: { ...createSettings().paths, userMusicRoots: [{ relativeRoot: 'family/alice', userId: 'user-1' }] },
      }),
    });

    const preview = await service.previewImportCandidate({ importCandidateId: 'candidate-1', targetUser });

    assert.equal(preview.library.previewFolderPath, '/data/music/Autechre/Amber');
    assert.equal(preview.naming.filePreviews[0].libraryPath, '/data/music/Autechre/Amber/01 Foil.flac');
    assert.equal(preview.library.rootFolderPolicy, 'single_root');
    assert.equal(preview.library.userRootPath, '/data/music');
    assert.equal(preview.library.reusePolicy.sameVolumeLinkMode, 'prefer_hardlink');
    assert.equal(preview.library.reusePolicy.duplicateLosslessPolicy, 'allow_canonical_primary_copy');
    assert.equal(preview.validation.warnings.some(({ code }) => code.startsWith('per_user_destination')), false);
    assert.equal(Object.hasOwn(preview.library, 'targetUser'), false);
    assert.equal(Object.hasOwn(preview.library, 'configuredUserRootPaths'), false);
  }
});

test('createImportCandidatePreviewService prefers canonical release naming when a shared naming plan is available', async () => {
  const service = createImportCandidatePreviewService({
    canonicalImportNamingService: {
      resolveCanonicalImportNaming: async () => ({
        canApply: true,
        fileNamesById: new Map([
          ['file-1', '01 - Foil.flac'],
        ]),
        relativeFolderPath: 'Autechre/Amber (1994)',
        strategy: 'canonical_release_default_template',
        warnings: [],
      }),
    },
    getImportCandidate: async () => createCandidate(),
    loadSettingsFn: async () => createSettings(),
  });

  const preview = await service.previewImportCandidate({ importCandidateId: 'candidate-1' });

  assert.equal(preview.library.previewFolderPath, '/data/music/Autechre/Amber (1994)');
  assert.equal(preview.staging.previewFolderPath, '/data/staging/import-candidates/candidate-1/Autechre/Amber (1994)');
  assert.equal(preview.naming.strategy, 'canonical_release_default_template');
  assert.equal(preview.naming.filePreviews[0].filename, '01 - Foil.flac');
  assert.equal(preview.naming.filePreviews[0].rawSourcePath, '/downloads/completed/Autechre/Amber/01 Foil.flac');
  assert.equal(preview.naming.filePreviews[0].sourcePath, '/data/downloads/completed/Autechre/Amber/01 Foil.flac');
  assert.equal(preview.naming.filePreviews[0].libraryPath, '/data/music/Autechre/Amber (1994)/01 - Foil.flac');
  assert.equal(preview.validation.warnings.some((warning) => warning.code === 'naming_preview_mirrors_candidate'), false);
});

test('createImportCandidatePreviewService keeps the mirrored fallback warning when canonical naming cannot be applied', async () => {
  const service = createImportCandidatePreviewService({
    canonicalImportNamingService: {
      resolveCanonicalImportNaming: async () => ({
        canApply: false,
        strategy: 'mirror_candidate_path',
        warnings: [{
          code: 'canonical_naming_track_count_mismatch',
          message: 'Track counts do not line up.',
        }],
      }),
    },
    getImportCandidate: async () => createCandidate(),
    loadSettingsFn: async () => createSettings(),
  });

  const preview = await service.previewImportCandidate({ importCandidateId: 'candidate-1' });

  assert.equal(preview.naming.strategy, 'mirror_candidate_path');
  assert.equal(preview.validation.warnings.some((warning) => warning.code === 'canonical_naming_track_count_mismatch'), true);
  assert.equal(preview.validation.warnings.some((warning) => warning.code === 'naming_preview_mirrors_candidate'), true);
  assert.equal(preview.naming.filePreviews[0].libraryPath, '/data/music/Autechre/Amber/01 Foil.flac');
});

test('createImportCandidatePreviewService blocks archive payload files until guarded extraction is implemented', async () => {
  const service = createImportCandidatePreviewService({
    getImportCandidate: async () => createCandidate({
      files: [{
        extension: '.zip',
        filename: 'archive.zip',
        id: 'file-archive',
      }],
    }),
    loadSettingsFn: async () => createSettings(),
  });

  const preview = await service.previewImportCandidate({ importCandidateId: 'candidate-1' });

  assert.equal(preview.validation.canPreview, false);
  assert.equal(preview.validation.blockers.some((blocker) => blocker.code === 'archive_payload_unsupported'), true);
});

test('createImportCandidatePreviewService blocks traversal filenames from provider payloads', async () => {
  const service = createImportCandidatePreviewService({
    getImportCandidate: async () => createCandidate({
      files: [{
        extension: '.flac',
        filename: '../unsafe.flac',
        id: 'file-unsafe',
      }],
    }),
    loadSettingsFn: async () => createSettings(),
  });

  const preview = await service.previewImportCandidate({ importCandidateId: 'candidate-1' });

  assert.equal(preview.validation.canPreview, false);
  assert.equal(preview.validation.blockers.some((blocker) => blocker.code === 'unsafe_source_filename_traversal'), true);
});
