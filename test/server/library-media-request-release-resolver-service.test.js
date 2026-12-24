/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { createApiError } from '../../src/server/auth.js';
import { createLibraryMediaRequestReleaseResolverService } from '../../src/server/library/library-media-request-release-resolver-service.js';

const albumId = '11111111-1111-4111-8111-111111111111';
const firstEditionId = '22222222-2222-4222-8222-222222222222';
const secondEditionId = '33333333-3333-4333-8333-333333333333';

function row(id, musicbrainzReleaseId, overrides = {}) {
  return { id, metadata_release_group_id: 'local-album', musicbrainz_release_id: musicbrainzReleaseId,
    title: 'Blue', status: 'Official', release_date: null, country: null, is_canonical: false, ...overrides };
}

function createFixture({ known = null, editions = [], catalog = [], textResults = [], importError = null, catalogError = null } = {}) {
  const imports = [];
  const catalogCalls = [];
  const resolver = createLibraryMediaRequestReleaseResolverService({
    findRelease: async () => known,
    listReleaseGroupReleases: async () => editions,
    metadataSearchService: { searchReleasesByArtistAndTitle: async () => ({ results: textResults }) },
    getReleaseGroupReleases: async (input) => {
      catalogCalls.push(input);
      if (catalogError) throw catalogError;
      return { results: catalog };
    },
    importReleaseById: async (input) => {
      imports.push(input);
      if (importError) throw importError;
      return { release: row('imported', input.releaseId) };
    },
  });
  const resolve = (input = {}) => resolver.resolveRelease({
    actorUserId: 'user-1', artistName: 'Joni Mitchell', releaseTitle: 'Blue', ...input,
  });
  return { catalogCalls, imports, resolve };
}

const unavailable = () => createApiError(503, 'musicbrainz_unavailable', 'provider detail');

test('a known edition is used without contacting MusicBrainz', async () => {
  const fixture = createFixture({ known: row('local-1', firstEditionId) });
  const { release, evidence } = await fixture.resolve({ musicbrainzReleaseId: firstEditionId });
  assert.deepEqual(release, { metadataReleaseId: 'local-1', metadataReleaseGroupId: 'local-album', musicbrainzReleaseId: firstEditionId });
  assert.equal(evidence.localReleaseMatchStrategy, 'musicbrainz_release_id');
  assert.equal(fixture.imports.length + fixture.catalogCalls.length, 0);
});

test('an unknown edition is imported for the person who asked', async () => {
  const fixture = createFixture();
  const { release, evidence } = await fixture.resolve({ musicbrainzReleaseId: firstEditionId.toUpperCase() });
  assert.equal(release.metadataReleaseId, 'imported');
  assert.equal(fixture.imports[0].releaseId, firstEditionId);
  assert.equal(fixture.imports[0].actorUserId, 'user-1');
  assert.equal(evidence.requestedMusicbrainzReleaseId, firstEditionId);
});

test('people asking for the same unknown album at once share one import, and a failure does not block the next', async () => {
  const stored = new Map();
  let active = 0;
  let imports = 0;
  const resolver = createLibraryMediaRequestReleaseResolverService({
    findRelease: async (id) => stored.get(id) ?? null,
    metadataSearchService: {},
    importReleaseById: async ({ releaseId }) => {
      active += 1;
      assert.equal(active, 1);
      imports += 1;
      await new Promise((resolve) => { setImmediate(resolve); });
      active -= 1;
      if (releaseId === albumId) throw unavailable();
      stored.set(releaseId, row(releaseId, releaseId));
      return { release: stored.get(releaseId) };
    },
  });
  const results = await Promise.allSettled([albumId, firstEditionId, firstEditionId, secondEditionId]
    .map((musicbrainzReleaseId) => resolver.resolveRelease({ artistName: 'Joni Mitchell', musicbrainzReleaseId, releaseTitle: 'Blue' })));
  assert.deepEqual(results.map(({ status }) => status), ['rejected', 'fulfilled', 'fulfilled', 'fulfilled']);
  assert.equal(imports, 3);
});

test('an album without an edition prefers the canonical local edition, then an official one', async () => {
  const canonical = createFixture({ editions: [row('official', firstEditionId, { release_date: '1971' }), row('canonical', secondEditionId, { is_canonical: true, status: 'Promotion' })] });
  assert.equal((await canonical.resolve({ releaseGroupId: albumId })).release.metadataReleaseId, 'canonical');
  const official = createFixture({ editions: [row('bootleg', firstEditionId, { status: 'Bootleg', release_date: '1970' }), row('official', secondEditionId, { release_date: '1971' })] });
  const resolved = await official.resolve({ releaseGroupId: albumId });
  assert.equal(resolved.release.metadataReleaseId, 'official');
  assert.equal(resolved.evidence.requestedReleaseGroupId, albumId);
  assert.equal(official.catalogCalls.length, 0);
});

test('an album known only by an unofficial edition asks MusicBrainz for the best one', async () => {
  const fixture = createFixture({
    editions: [row('bootleg', firstEditionId, { status: 'Bootleg' })],
    catalog: [
      { musicbrainzReleaseId: firstEditionId, status: 'Bootleg', releaseDate: '1970', title: 'Blue' },
      { musicbrainzReleaseId: secondEditionId, status: 'Official', releaseDate: '1971', title: 'Blue' },
    ],
  });
  assert.equal((await fixture.resolve({ releaseGroupId: albumId })).release.metadataReleaseId, 'imported');
  assert.deepEqual(fixture.catalogCalls, [{ releaseGroupId: albumId, limit: 25, offset: 0 }]);
  assert.equal(fixture.imports[0].releaseId, secondEditionId);
});

test('any local edition keeps an album request working while MusicBrainz is down', async () => {
  const fixture = createFixture({ editions: [row('bootleg', firstEditionId, { status: 'Bootleg' })], catalogError: unavailable() });
  assert.equal((await fixture.resolve({ releaseGroupId: albumId })).release.metadataReleaseId, 'bootleg');
});

test('an outage asks the person to try again without exposing provider detail', async () => {
  for (const [options, input] of [
    [{ importError: unavailable() }, { musicbrainzReleaseId: firstEditionId }],
    [{ catalogError: unavailable() }, { releaseGroupId: albumId }],
  ]) {
    await assert.rejects(createFixture(options).resolve(input), (error) => {
      assert.equal(error.status, 503);
      assert.equal(error.code, 'media_request_metadata_unavailable');
      assert.equal(error.message, 'Album details could not be loaded right now. Nothing was saved. Please try again in a moment.');
      return true;
    });
  }
});

test('an album MusicBrainz does not have is reported as not found', async () => {
  const missing = createApiError(404, 'musicbrainz_not_found', 'provider detail');
  for (const [options, input] of [
    [{ importError: missing }, { musicbrainzReleaseId: firstEditionId }],
    [{ catalogError: missing }, { releaseGroupId: albumId }],
    [{ catalog: [] }, { releaseGroupId: albumId }],
  ]) {
    await assert.rejects(createFixture(options).resolve(input), { status: 404, code: 'media_request_release_not_found' });
  }
});

test('typed requests match only an exact artist and title, ignoring case and spacing', async () => {
  const result = (id, artistName, title, extra = {}) => ({ id, artistName, title, releaseGroupId: 'album-x', releaseGroupTitle: title,
    source: { musicbrainzReleaseId: null }, ...extra });
  const loose = createFixture({ textResults: [result('kind', 'Joni Mitchell', 'Kind of Blue'), result('other', 'Joni', 'Blue')] });
  const unmatched = await loose.resolve();
  assert.equal(unmatched.release, null);
  assert.equal(unmatched.evidence.localReleaseMatchStrategy, 'none');
  const exact = createFixture({ textResults: [result('kind', 'Joni Mitchell', 'Kind of Blue'), result('blue', 'JONI  Mitchell', ' blue ')] });
  const matched = await exact.resolve();
  assert.equal(matched.release.metadataReleaseId, 'blue');
  assert.equal(matched.evidence.localReleaseMatchStrategy, 'exact_artist_title');
  const byAlbumTitle = createFixture({ textResults: [result('deluxe', 'Joni Mitchell', 'Blue (Deluxe)', { releaseGroupTitle: 'Blue' })] });
  assert.equal((await byAlbumTitle.resolve()).release.metadataReleaseId, 'deluxe');
});

test('a request with no album title stays unmatched and a malformed ID falls back to the text', async () => {
  const fixture = createFixture({ textResults: [{ id: 'blue', artistName: 'Joni Mitchell', title: 'Blue', releaseGroupId: 'album-x', source: {} }] });
  assert.equal((await fixture.resolve({ releaseTitle: null })).release, null);
  assert.equal((await fixture.resolve({ musicbrainzReleaseId: 'not-an-id', releaseGroupId: 42 })).release.metadataReleaseId, 'blue');
  assert.equal(fixture.imports.length, 0);
});
