/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { effectScope, nextTick, reactive } from 'vue';
import { useAlbumRequestDialog } from '../../src/client/composables/useAlbumRequestDialog.js';

const release = { artistCredit: 'Radiohead', releaseGroup: { id: 'rg-1' }, title: 'The Bends' };
const users = [{ id: 'admin-1', username: 'admin' }, { id: 'listener-1', username: 'listener' }];

function start(t, { role = 'requester', submitRequest = async () => ({ mediaRequest: {} }) } = {}) {
  const session = reactive({ user: { id: role === 'admin' ? 'admin-1' : 'listener-1', role } });
  const submit = t.mock.fn(submitRequest);
  const fetchUsers = t.mock.fn(async () => ({ users: users.map((user) => ({ ...user, mediaRequestTarget: { eligible: true } })) }));
  const onRequested = t.mock.fn();
  const scope = effectScope();
  t.after(() => scope.stop());
  const dialog = scope.run(() => useAlbumRequestDialog({
    fetchUsersFn: fetchUsers,
    getUser: () => session.user,
    onRequested,
    submitRequest: submit,
    toast: { error() {}, info() {}, success() {} },
  }));
  return { ...dialog, fetchUsers, onRequested, session, submit };
}

test('asking for yourself closes the dialog and reports the album', async (t) => {
  const dialog = start(t);
  dialog.open(release);
  assert.equal(dialog.dialogProps.value.open, true);
  assert.deepEqual(dialog.dialogProps.value.release, release);
  assert.equal(dialog.fetchUsers.mock.callCount(), 0);

  await dialog.confirm({ requestedForUserId: null });
  assert.equal(dialog.dialogProps.value.open, false);
  assert.deepEqual(dialog.onRequested.mock.calls.map((call) => call.arguments), [[{ release, requestedForUserId: null }]]);
});

test('the page is told only after the dialog has closed, so focus can return to the card first', async (t) => {
  const order = [];
  const dialog = start(t);
  dialog.onRequested.mock.mockImplementation(() => { order.push(`told, open: ${dialog.dialogProps.value.open}`); });
  dialog.open(release);
  const confirmed = dialog.confirm({ requestedForUserId: null });
  await confirmed;
  assert.deepEqual(order, ['told, open: false']);
});

test('an owner can ask for someone else, and picking themselves counts as asking for themselves', async (t) => {
  const dialog = start(t, { role: 'admin' });
  dialog.open(release);
  await nextTick();
  await nextTick();
  assert.deepEqual(dialog.dialogProps.value.users.map((user) => user.id), ['admin-1', 'listener-1']);

  await dialog.confirm({ requestedForUserId: 'listener-1' });
  dialog.open(release);
  await dialog.confirm({ requestedForUserId: 'admin-1' });
  assert.deepEqual(dialog.onRequested.mock.calls.map((call) => call.arguments[0].requestedForUserId), ['listener-1', null]);
});

test('an error stays in the dialog until something changes', async (t) => {
  const dialog = start(t, { submitRequest: async () => { throw new Error('Please try again.'); } });
  dialog.open(release);
  await dialog.confirm({ requestedForUserId: null });
  assert.equal(dialog.dialogProps.value.open, true);
  assert.match(dialog.dialogProps.value.errorMessage, /try again/u);
  assert.equal(dialog.onRequested.mock.callCount(), 0);

  dialog.requestedForUserId.value = 'listener-2';
  await nextTick();
  assert.equal(dialog.dialogProps.value.errorMessage, null);
});

test('it cannot close while sending', async (t) => {
  let answer;
  const dialog = start(t, { submitRequest: () => new Promise((resolve) => { answer = resolve; }) });
  dialog.open(release);
  const confirmed = dialog.confirm({ requestedForUserId: null });
  assert.equal(dialog.dialogProps.value.loading, true);
  assert.equal(dialog.isRequesting(release), true);
  dialog.close();
  assert.equal(dialog.dialogProps.value.open, true);

  answer({ mediaRequest: {} });
  await confirmed;
  assert.equal(dialog.isRequesting(release), false);
  dialog.open(release);
  dialog.close();
  assert.equal(dialog.dialogProps.value.open, false);
});

test('leaving the page or the account while sending drops the late answer', async (t) => {
  let answer;
  const dialog = start(t, { submitRequest: () => new Promise((resolve) => { answer = resolve; }) });
  dialog.open(release);
  const confirmed = dialog.confirm({ requestedForUserId: null });
  dialog.reset();
  assert.equal(dialog.dialogProps.value.open, false);

  const nextAlbum = { ...release, releaseGroup: { id: 'rg-2' }, title: 'Kid A' };
  dialog.session.user = { id: 'listener-2', role: 'requester' };
  dialog.open(nextAlbum);
  answer({ mediaRequest: {} });
  await confirmed;
  assert.equal(dialog.dialogProps.value.open, true);
  assert.deepEqual(dialog.dialogProps.value.release, nextAlbum);
  assert.equal(dialog.onRequested.mock.callCount(), 0);
});
