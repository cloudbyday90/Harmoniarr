/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * Licensed under GPL-3.0-or-later. See LICENSE.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { effectScope, nextTick, ref } from 'vue';
import { useAlbumCovers } from '../../src/client/composables/useAlbumCovers.js';
import { getRequestRelease } from '../../src/client/lib/release-artwork-resolve.js';
import { getRequestStatusCode } from '../../src/client/lib/request-status.js';

const albumRequest = (requestState = 'needs_fetch') => ({
  existingMatch: { musicbrainzReleaseGroupId: 'rg-1', musicbrainzReleaseId: 'release-1' }, id: 'request-1', requestState,
});
const askedIds = (calls) => calls.map((asks) => asks.map(({ ownerId }) => ownerId));

function createFixture(t, initial, { outcomes = [], ...options } = {}) {
  const albums = ref(initial);
  const covers = {};
  const calls = [];
  const scope = effectScope();
  t.after(() => scope.stop());
  const { getAlbumCover } = scope.run(() => useAlbumCovers({
    getAlbums: () => albums.value,
    createArtworkBatchResolve: () => ({
      getResolved: (ownerType, ownerId) => covers[`${ownerType}:${ownerId}`] ?? null,
      resolve: async (asks) => { calls.push(asks); return outcomes.shift() ?? { failedBatches: 0 }; },
    }),
    ...options,
  }));
  return {
    calls, covers, getAlbumCover,
    async refresh(list) { albums.value = list; await nextTick(); await nextTick(); },
  };
}

const createRequestFixture = (t, initial, options) => createFixture(t, initial, {
  releaseOf: getRequestRelease, statusOf: getRequestStatusCode, ...options,
});

test('a refreshing request list asks for each cover once, and again when a request moves on', async (t) => {
  const { calls, refresh } = createRequestFixture(t, [albumRequest()]);
  assert.deepEqual(askedIds(calls), [['release-1', 'rg-1']]);

  await refresh([albumRequest()]);
  assert.equal(calls.length, 1);

  // Its songs are in the library now, so there may be a saved cover.
  await refresh([albumRequest('already_exists')]);
  assert.deepEqual(askedIds(calls), [['release-1', 'rg-1'], ['release-1', 'rg-1']]);
});

test('two requests for one album at different steps do not keep asking', async (t) => {
  const list = () => [albumRequest(), { ...albumRequest('already_exists'), id: 'request-2' }];
  const { calls, refresh } = createRequestFixture(t, list());
  await refresh(list());
  await refresh(list());
  assert.equal(calls.length, 1);
});

test('covers that could not be asked for are asked for on the next refresh', async (t) => {
  const { calls, refresh } = createRequestFixture(t, [albumRequest()], { outcomes: [{ failedBatches: 1 }] });
  await refresh([albumRequest()]);
  await refresh([albumRequest()]);
  assert.equal(calls.length, 2);
});

test('a request without an album asks for nothing and has no cover', async (t) => {
  const pastedLink = { id: 'request-1', requestKind: 'external_url', requestState: 'needs_review' };
  const { calls, covers, getAlbumCover } = createRequestFixture(t, [pastedLink]);
  covers['musicbrainz_release:release-1'] = { assetId: 'asset-1', url: '/cover.jpg' };

  assert.deepEqual(calls, []);
  assert.equal(getAlbumCover(pastedLink), null);
  assert.equal(getAlbumCover(albumRequest()).url, '/cover.jpg');
});

test('new releases ask again when an album without a cover arrives in the library, but not when it has one', async (t) => {
  const newRelease = (releaseGroupId) => ({ id: null, musicbrainzReleaseId: null, releaseGroupId });
  const statuses = ref({});
  const { calls, covers, getAlbumCover } = createFixture(t, [newRelease('rg-with-cover'), newRelease('rg-without-cover')], {
    statusOf: (release) => statuses.value[release.releaseGroupId] ?? null,
  });
  assert.deepEqual(askedIds(calls), [['rg-with-cover', 'rg-without-cover']]);
  covers['musicbrainz_release_group:rg-with-cover'] = { url: '/online.jpg' };

  statuses.value = { 'rg-with-cover': 'in_library', 'rg-without-cover': 'in_library' };
  await nextTick();
  assert.deepEqual(askedIds(calls).slice(1), [['rg-without-cover']]);
  assert.equal(getAlbumCover(newRelease('rg-with-cover')).url, '/online.jpg');
});
