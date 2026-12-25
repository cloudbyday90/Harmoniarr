/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import { computed, nextTick, ref, watch } from 'vue';
import { getErrorMessage } from '../lib/error-utils.js';
import { sessionStore } from '../state/session.js';
import { useReleaseRequest } from './useReleaseRequest.js';
import { useRequestUsers } from './useRequestUsers.js';

/**
 * The "Request this release?" dialog, shared by every page with album cards.
 *
 * @param {object} options
 * @param {(event: { release: object, requestedForUserId: string | null }) => void} options.onRequested
 *   Called after a request succeeded. `requestedForUserId` is `null` when the
 *   viewer asked for themselves.
 */
export function useAlbumRequestDialog({
  fetchUsersFn,
  getUser = () => sessionStore.state.user,
  onRequested,
  submitRequest,
  toast,
}) {
  const getCurrentUserId = () => getUser()?.id ?? null;
  const { isRequested, isRequesting, requestRelease } = useReleaseRequest({ getCurrentUserId, submitRequest, toast });
  const { loadUsers, users } = useRequestUsers({ fetchUsersFn });

  const isOpen = ref(false);
  const release = ref(null);
  const requestedForUserId = ref(null);
  const errorMessage = ref(null);
  let session = 0;

  const isAdmin = computed(() => getUser()?.role === 'admin');
  const recipient = computed(() => ({ requestedForUserId: requestedForUserId.value }));
  const isSending = computed(() => (release.value ? isRequesting(release.value, recipient.value) : false));

  const dialogProps = computed(() => ({
    errorMessage: errorMessage.value,
    loading: isSending.value,
    open: isOpen.value,
    release: release.value,
    requested: release.value ? isRequested(release.value, recipient.value) : false,
    users: isAdmin.value ? users.value : [],
  }));

  watch(requestedForUserId, () => {
    errorMessage.value = null;
  });

  /** Closes the dialog whatever it is doing, for when the page or the account changes. */
  function reset() {
    session += 1;
    isOpen.value = false;
    release.value = null;
    errorMessage.value = null;
  }

  function open(nextRelease) {
    reset();
    requestedForUserId.value = null;
    release.value = nextRelease;
    isOpen.value = true;
    if (isAdmin.value) void loadUsers();
  }

  function close() {
    if (!isSending.value) reset();
  }

  async function confirm({ requestedForUserId: forUserId = null } = {}) {
    if (!release.value) return;
    const asked = { release: release.value, session, userId: getCurrentUserId() };
    errorMessage.value = null;
    const result = await requestRelease(asked.release, { requestedForUserId: forUserId });
    if (asked.session !== session) return;

    if (result.ok) {
      reset();
      // The closing dialog hands focus back to the card before the card changes.
      await nextTick();
      if (asked.userId === getCurrentUserId()) {
        onRequested({ release: asked.release, requestedForUserId: forUserId === asked.userId ? null : forUserId });
      }
    } else if (!result.skipped) {
      errorMessage.value = getErrorMessage(result.error, 'Request failed. Please try again.');
    }
  }

  return { close, confirm, dialogProps, isRequesting, open, requestedForUserId, reset };
}
