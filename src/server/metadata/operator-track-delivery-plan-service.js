/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */
import { posix as path } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { getPool } from '../database.js';
import { loadSettings } from '../settings.js';
import { getDefaultSettings } from '../validators/settings-validator.js';
import { createOperatorTrackAcquisitionStore } from './operator-track-acquisition-store.js';
import { refuseOperatorTrackFiles } from './operator-track-file-policy.js';

const normalize = value => typeof value === 'string' ? value.replaceAll('\\', '/').replace(/\/+$/u, '') : '';
const within = (filePath, root) => path.resolve(normalize(filePath)).toLowerCase().startsWith(`${path.resolve(normalize(root)).toLowerCase()}/`);
// The recipients share one folder, so two tracks must never claim the same file.
const assertSeparatePaths = files => {
  if (new Set(files.map(file => path.resolve(normalize(file.libraryTarget?.path ?? file.libraryPath)).toLowerCase())).size !== files.length) throw refuseOperatorTrackFiles();
};

export function createOperatorTrackDeliveryPlanService({ getPoolFn = getPool,
  store = createOperatorTrackAcquisitionStore({ getPoolFn }), loadSettingsFn = loadSettings,
  useCombinedRootRead = true } = {}) {
  // Everyone's tracks go to the shared music folder, but only for a current, enabled person.
  async function resolveDeliveryRoot({ ownerId, queryable = null, settings = null, expectedTransactionId = null }) {
    let musicRoot; let owner;
    if (settings === null && useCombinedRootRead === true && loadSettingsFn === loadSettings && typeof store.readOwnerRootContext === 'function') {
      const context = await store.readOwnerRootContext({ ownerId, queryable,
        ...(expectedTransactionId ? { expectedTransactionId } : {}) });
      owner = context?.owner;
      musicRoot = context?.hasMusicRootSetting ? context.musicRoot : getDefaultSettings().paths.music;
    } else {
      const currentSettings = settings ?? await loadSettingsFn(queryable ?? getPoolFn());
      musicRoot = currentSettings.paths?.music;
      owner = await store.readDeliveryOwner({ ownerId, queryable });
    }
    if (!musicRoot || !owner || owner.is_disabled === true) throw refuseOperatorTrackFiles();
    const root = normalize(musicRoot);
    if (!root) throw refuseOperatorTrackFiles();
    return root;
  }
  async function readRoots({ selection, settings = null, queryable = null }) {
    const currentSettings = settings ?? await loadSettingsFn(queryable ?? getPoolFn());
    const musicRoot = currentSettings.paths?.music;
    if (!musicRoot) throw refuseOperatorTrackFiles();
    const roots = [];
    for (const participant of selection.participants) {
      roots.push({ participant, root: await resolveDeliveryRoot({ ownerId: participant.ownerId, queryable, settings: currentSettings }) });
    }
    if (roots.length !== 2 || roots[0].participant.ownerId === roots[1].participant.ownerId) throw refuseOperatorTrackFiles();
    return roots;
  }
  async function planFilePreviews({ selection, filePreviews, relativeFolderPath, settings, queryable = null }) {
    const roots = await readRoots({ selection, settings, queryable });
    const planned = filePreviews.map(file => {
      const binding = selection.bindings.find(entry => entry.fileId === file.fileId);
      const target = roots.find(entry => entry.participant.scope.tracks[0].metadataTrackId === binding?.track.metadataTrackId);
      if (!target) throw refuseOperatorTrackFiles();
      return { ...file, libraryPath: path.join(target.root, relativeFolderPath, file.filename),
        delivery: { ...target.participant, libraryRoot: target.root } };
    });
    assertSeparatePaths(planned);
    return planned;
  }
  async function assertPreviewCurrent({ selection, files, queryable = null }) {
    const roots = await readRoots({ selection, queryable });
    if (files?.length !== selection.bindings.length) throw refuseOperatorTrackFiles();
    assertSeparatePaths(files);
    for (const binding of selection.bindings) {
      const file = files.find(entry => entry.fileId === binding.fileId);
      const target = roots.find(entry => entry.participant.scope.tracks[0].metadataTrackId === binding.track.metadataTrackId);
      if (!target || !file || !isDeepStrictEqual(file.delivery, { ...target.participant, libraryRoot: target.root })
        || !within(file.libraryTarget?.path ?? file.libraryPath, target.root)) throw refuseOperatorTrackFiles();
    }
  }
  return { planFilePreviews, assertPreviewCurrent, assertRecipientsCurrent: readRoots, resolveDeliveryRoot };
}
