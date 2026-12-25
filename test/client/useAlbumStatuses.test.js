/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { effectScope, nextTick, ref } from 'vue';
import { useAlbumStatuses } from '../../src/client/composables/useAlbumStatuses.js';

const album = (id) => ({ releaseGroup: { id }, title: id });
const settle = () => new Promise((resolve) => { setImmediate(resolve); });

/** Runs the composable with a fake server. `answers` maps an album to its status. */
function start(t, { answers = {}, releases = ref([]), user = ref('listener'), fetchStatuses } = {}) {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const fetchDouble = t.mock.fn(fetchStatuses ?? (async ({ releaseGroupIds }) => ({
    statuses: Object.fromEntries(releaseGroupIds.filter((id) => answers[id]).map((id) => [id, answers[id]])),
  })));
  const scope = effectScope();
  t.after(() => scope.stop());
  const statuses = scope.run(() => useAlbumStatuses({
    fetchStatuses: fetchDouble,
    getCurrentUserId: () => user.value,
    getReleases: () => releases.value,
    pollIntervalMs: 1000,
  }));
  return {
    ...statuses,
    answers,
    askedFor: () => fetchDouble.mock.calls.map((call) => call.arguments[0].releaseGroupIds),
    poll: async () => { t.mock.timers.tick(1000); await settle(); },
    releases,
    scope,
    user,
  };
}

test('it asks once for the albums on screen and labels them', async (t) => {
  const page = start(t, {
    answers: { 'rg-1': 'requested', 'rg-2': 'in_library' },
    releases: ref([album('RG-1'), album('rg-1'), { releaseGroupId: 'rg-2' }, album('rg-3'), { title: 'No ID' }]),
  });
  await settle();

  assert.deepEqual(page.askedFor(), [['rg-1', 'rg-2', 'rg-3']]);
  assert.equal(page.statusOf(album('RG-1')), 'requested');
  assert.equal(page.statusOf({ releaseGroupId: 'rg-2' }), 'in_library');
  assert.equal(page.statusOf(album('rg-3')), null);
  assert.equal(page.statusOf({ title: 'No ID' }), null);
});

test('it asks in groups of 50, and only about new albums when more load', async (t) => {
  const page = start(t, { releases: ref(Array.from({ length: 120 }, (_value, index) => album(`rg-${index}`))) });
  await settle();
  assert.deepEqual(page.askedFor().map((ids) => ids.length), [50, 50, 20]);

  page.releases.value = [...page.releases.value, album('rg-new')];
  await nextTick();
  await settle();
  assert.deepEqual(page.askedFor().slice(3), [['rg-new']]);
});

test('it asks nothing for an empty page', async (t) => {
  const page = start(t);
  await settle();
  await page.poll();
  assert.deepEqual(page.askedFor(), []);
});

test('it asks again only for albums that can still change', async (t) => {
  const page = start(t, {
    answers: { 'rg-1': 'requested', 'rg-2': 'downloading', 'rg-3': 'in_library' },
    releases: ref(['rg-1', 'rg-2', 'rg-3', 'rg-4'].map(album)),
  });
  await settle();

  Object.assign(page.answers, { 'rg-1': 'downloading', 'rg-2': 'in_library' });
  await page.poll();
  assert.deepEqual(page.askedFor()[1], ['rg-1', 'rg-2']);
  assert.equal(page.statusOf(album('rg-1')), 'downloading');
  assert.equal(page.statusOf(album('rg-2')), 'in_library');

  page.answers['rg-1'] = 'in_library';
  await page.poll();
  await page.poll();
  assert.deepEqual(page.askedFor().slice(2), [['rg-1']]);
});

test('it does not ask while the tab is hidden', async (t) => {
  const page = start(t, { answers: { 'rg-1': 'requested' }, releases: ref([album('rg-1')]) });
  await settle();

  globalThis.document = { hidden: true };
  t.after(() => { delete globalThis.document; });
  await page.poll();
  assert.equal(page.askedFor().length, 1);

  globalThis.document.hidden = false;
  await page.poll();
  assert.equal(page.askedFor().length, 2);
});

test('a failed lookup throws nothing, keeps the last labels and is tried again', async (t) => {
  let fails = true;
  const page = start(t, {
    fetchStatuses: async () => {
      if (fails) throw new Error('offline');
      return { statuses: { 'rg-1': 'requested' } };
    },
    releases: ref([album('rg-1')]),
  });
  await settle();
  assert.equal(page.statusOf(album('rg-1')), null);

  fails = false;
  await page.poll();
  assert.equal(page.statusOf(album('rg-1')), 'requested');

  fails = true;
  await page.poll();
  assert.equal(page.statusOf(album('rg-1')), 'requested');
});

test('a late answer for the previous person or the previous results is dropped', async (t) => {
  const waiting = [];
  const page = start(t, {
    fetchStatuses: ({ releaseGroupIds }) => new Promise((resolve) => { waiting.push({ releaseGroupIds, resolve }); }),
    releases: ref([album('rg-1')]),
  });

  page.user.value = 'someone-else';
  await nextTick();
  assert.equal(waiting.length, 2);
  waiting[0].resolve({ statuses: { 'rg-1': 'requested' } });
  await settle();
  assert.equal(page.statusOf(album('rg-1')), null);

  page.releases.value = [album('rg-2')];
  await nextTick();
  waiting[1].resolve({ statuses: { 'rg-1': 'requested' } });
  await settle();
  assert.equal(page.statusOf(album('rg-1')), null);
});

test('changing the signed-in person clears every label at once', async (t) => {
  const page = start(t, { answers: { 'rg-1': 'requested' }, releases: ref([album('rg-1'), album('rg-2')]) });
  await settle();
  page.markRequested(album('rg-2'));

  delete page.answers['rg-1'];
  page.user.value = 'someone-else';
  assert.equal(page.statusOf(album('rg-1')), null);
  assert.equal(page.statusOf(album('rg-2')), null);
  await settle();
  assert.equal(page.statusOf(album('rg-1')), null);
});

test('asking for an album says Requested at once and then follows the server', async (t) => {
  const page = start(t, { releases: ref([album('rg-1'), album('rg-2')]) });
  await settle();

  page.answers['rg-1'] = 'downloading';
  page.markRequested(album('rg-1'));
  assert.equal(page.statusOf(album('rg-1')), 'requested');
  await settle();
  assert.deepEqual(page.askedFor()[1], ['rg-1']);
  assert.equal(page.statusOf(album('rg-1')), 'downloading');

  page.markRequested(album('rg-1'));
  assert.equal(page.statusOf(album('rg-1')), 'downloading');
});

test('it stops asking when the page closes', async (t) => {
  const page = start(t, { answers: { 'rg-1': 'requested' }, releases: ref([album('rg-1')]) });
  await settle();
  page.scope.stop();
  await page.poll();
  assert.equal(page.askedFor().length, 1);
});
