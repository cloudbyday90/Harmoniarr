/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */
import { throwIfMediaCancelled } from '../media/media-cancellation.js';
import { isDeepStrictEqual } from 'node:util';
import { createOperatorTrackDeliveryProgressStore } from './operator-track-delivery-progress-store.js';
import { createOperatorTrackScopeVerificationService } from './operator-track-scope-verification-service.js';
import { fingerprintOperatorTrackFile } from './operator-track-file-evidence-service.js';
import { assertOperatorTrackMedia, refuseOperatorTrackFiles } from './operator-track-file-policy.js';
import { captureTrackDeliveryPlans, readTrackDeliveryProgress, startedInPersonalFolders } from './operator-track-delivery-progress-policy.js';
import { createMediaInspectionService } from '../media/media-inspection-service.js';

// A delivered file that is gone is no longer the delivery on record.
const refuseMissingFile = error => {
  throw ['ENOENT', 'ENOTDIR'].includes(error?.code) ? refuseOperatorTrackFiles() : error;
};

export function createOperatorTrackDeliveryRecoveryService({ store = createOperatorTrackDeliveryProgressStore(),
  verifier = createOperatorTrackScopeVerificationService(), fingerprintTrackFile = fingerprintOperatorTrackFile,
  mediaInspectionService = createMediaInspectionService() } = {}) {
  async function resolveDelivered({ importCandidateId, files, queryable = null, selection = null, signal }) {
    throwIfMediaCancelled(signal);
    const candidate = await store.readCandidate({ importCandidateId, queryable });
    throwIfMediaCancelled(signal);
    if (!Object.hasOwn(candidate?.normalizedPayload ?? {}, 'operatorTrackDeliveryProgress')) return new Map();
    if (candidate.status !== 'import_pending') throw refuseOperatorTrackFiles();
    selection ??= await verifier.assertCandidateCurrent(candidate, { queryable });
    const deliveries = readTrackDeliveryProgress(candidate, selection); const result = new Map();
    const plans = captureTrackDeliveryPlans(files);
    if (startedInPersonalFolders(candidate, plans)) return result;
    if (!isDeepStrictEqual(candidate.normalizedPayload.operatorTrackDeliveryProgress.plans, plans)) throw refuseOperatorTrackFiles();
    for (const operation of deliveries) {
      throwIfMediaCancelled(signal);
      const file = files.find(entry => entry.fileId === operation.fileId);
      if (!file || file.libraryTarget?.path !== operation.libraryPath || !isDeepStrictEqual(file.delivery, operation.delivery)) throw refuseOperatorTrackFiles();
      const readEvidence = () => fingerprintTrackFile(operation.libraryPath, { libraryRoot: file.delivery.libraryRoot }).catch(refuseMissingFile);
      const before = await readEvidence();
      if (!isDeepStrictEqual(before, operation.trackFileEvidence)) throw refuseOperatorTrackFiles();
      assertOperatorTrackMedia({ track: operation.verifiedTrack, releaseMbid: selection.releaseMbid,
        inspection: await mediaInspectionService.inspectSourceFile({ sourcePath: operation.libraryPath, ...(signal ? { signal } : {}) }) });
      throwIfMediaCancelled(signal);
      if (!isDeepStrictEqual(before, await readEvidence())) throw refuseOperatorTrackFiles();
      result.set(operation.fileId, operation);
    }
    throwIfMediaCancelled(signal);
    return result;
  }
  return { resolveDelivered };
}
