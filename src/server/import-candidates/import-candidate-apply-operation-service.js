/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <https://www.gnu.org/licenses/>.
 */

import { copyFile, link, mkdir, rm, stat } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { buildFilesystemFailure, isFilesystemFailure } from '../filesystem-failure-policy.js';
import { createMediaFilesystemService } from '../media/media-filesystem-service.js';
import { createOperatorTrackScopeVerificationService } from '../metadata/operator-track-scope-verification-service.js';
import { getPool } from '../database.js';
import { createMediaInspectionService } from '../media/media-inspection-service.js';
import { assertOperatorTrackMedia, refuseOperatorTrackFiles } from '../metadata/operator-track-file-policy.js';
import { fingerprintOperatorTrackFile } from '../metadata/operator-track-file-evidence-service.js';
import { createOperatorTrackDeliveryRecoveryService } from '../metadata/operator-track-delivery-recovery-service.js';
import { createOperatorTrackDeliveryProgressService } from '../metadata/operator-track-delivery-progress-service.js';
import { createOperatorTrackDeliveryProgressStore } from '../metadata/operator-track-delivery-progress-store.js';
import { recordImportOperation } from './import-candidate-operation-repository.js';
import { assertSafeAutoApplyInputs } from './import-candidate-safe-auto-apply-input-policy.js';

function buildBlockedError(message) {
  const error = new Error(message);
  error.code = 'import_candidate_apply_not_ready';
  return error;
}

function buildNotAttemptedOperation(file) {
  return {
    errorMessage: 'The candidate apply run stopped after an earlier file failure.',
    fileId: file.fileId,
    filename: file.filename,
    libraryPath: file.libraryTarget?.path ?? null,
    sourcePath: file.sourceFile?.path ?? null,
    stagingPath: file.stagingTarget?.path ?? null,
    status: 'not_attempted',
    steps: [],
    transcodeExecution: {
      mode: 'preflight_only',
      status: 'not_attempted',
      warnings: [],
    },
  };
}

function buildSkippedOperation(file) {
  return {
    errorMessage: file.status?.message ?? 'The file was skipped during import apply by operator decision.',
    fileId: file.fileId,
    filename: file.filename,
    libraryPath: file.libraryTarget?.path ?? null,
    sourcePath: file.sourceFile?.path ?? null,
    stagingPath: file.stagingTarget?.path ?? null,
    status: 'skipped',
    steps: [],
    transcodeExecution: {
      mode: 'preflight_only',
      status: 'not_required',
      warnings: [],
    },
  };
}

function resolvePendingStep(file) {
  if (file?.stagingTarget?.exists) {
    return {
      destinationPath: file.libraryTarget?.path ?? null,
      sourcePath: file.stagingTarget?.path ?? null,
      stepType: 'finalize',
    };
  }

  return {
    destinationPath: file?.stagingTarget?.path ?? null,
    sourcePath: file?.sourceFile?.path ?? null,
    stepType: 'stage',
  };
}

function normalizeExpectedSize(value) {
  const size = Number(value);
  return Number.isFinite(size) && size >= 0 ? size : null;
}

function buildMutationIntent({
  destinationPath,
  expectedSizeBytes,
  file,
  operationPosition,
  removeSourceAfterSuccess,
  requestedMode,
  sourcePath,
  startedAt,
  stepType,
}) {
  return {
    destinationPath,
    expectedSizeBytes: normalizeExpectedSize(expectedSizeBytes),
    fileId: file.fileId,
    filename: file.filename,
    operationPosition,
    removeSourceAfterSuccess: Boolean(removeSourceAfterSuccess),
    requestedMode,
    sourcePath,
    startedAt,
    stepType,
  };
}

function buildRecoveredMutationStep(intent) {
  return {
    appliedMode: intent.requestedMode,
    destinationPath: intent.destinationPath,
    fallbackFromMode: null,
    fallbackReason: null,
    requestedMode: intent.requestedMode,
    sourcePath: intent.sourcePath,
    status: 'applied',
    stepType: intent.stepType,
    transport: 'confirmed_after_restart',
    verification: {
      destinationExists: true,
      destinationSizeBytes: intent.expectedSizeBytes,
      hardlinkSharedInode: null,
      sourceExistsAfterSuccess: !intent.removeSourceAfterSuccess,
      sourceRemoved: intent.removeSourceAfterSuccess,
      sourceSizeBytes: intent.expectedSizeBytes,
    },
  };
}

export function createImportCandidateApplyOperationService({
  copyFileFn = copyFile,
  linkFn = link,
  mkdirFn = mkdir,
  mediaFilesystemService = null,
  mediaTranscodeExecutionService = null,
  onMutationIntent = async () => {},
  recordImportOperationFn = recordImportOperation,
  removeFileFn = rm,
  statFn = stat,
  getPoolFn = getPool,
  mediaInspectionService = createMediaInspectionService(),
  fingerprintTrackFile = fingerprintOperatorTrackFile,
  trackDeliveryRecoveryService = null,
  trackDeliveryProgressService = null,
  assertTrackScopeCurrent = createOperatorTrackScopeVerificationService({ getPoolFn }).assertCandidateIdCurrent,
} = {}) {
  const resolvedMediaFilesystemService = mediaFilesystemService ?? createMediaFilesystemService({
    copyFileFn,
    linkFn,
    mkdirFn,
    removeFileFn,
    statFn,
  });
  const recoveryService = trackDeliveryRecoveryService ?? createOperatorTrackDeliveryRecoveryService({
    store: createOperatorTrackDeliveryProgressStore({ getPoolFn }),
    verifier: createOperatorTrackScopeVerificationService({ getPoolFn }), mediaInspectionService, fingerprintTrackFile });
  const progressService = trackDeliveryProgressService ?? createOperatorTrackDeliveryProgressService({ getPoolFn, mediaInspectionService, fingerprintTrackFile });

  async function applyImportCandidatePreview({
    applyPreview,
    applySafetyMode = 'manual',
    assertSafeAutoPolicyCurrent = async () => {},
    executionMode = 'move',
    importCandidateId = null,
    onMutationIntent: onMutationIntentFn = onMutationIntent,
    operationPositionStart = 0,
    operationRunId = null,
    expectedLease = null,
  }) {
    if (!Array.isArray(applyPreview?.files)) {
      throw new Error('applyPreview.files must be an array');
    }
    const trackSelection = await assertTrackScopeCurrent(importCandidateId, { applyPreview });
    if (trackSelection?.sharedDelivery && operationRunId && !expectedLease) throw refuseOperatorTrackFiles();
    const delivered = trackSelection?.sharedDelivery
      ? await recoveryService.resolveDelivered({ importCandidateId, files: applyPreview.files, selection: trackSelection }) : new Map();
    if (trackSelection && applyPreview.files.some(file => file.recovery?.confirmedFinalizeIntent && !delivered.has(file.fileId))) throw refuseOperatorTrackFiles();
    if (trackSelection?.sharedDelivery) {
      if (applyPreview.files.some(file => file.recovery && !delivered.has(file.fileId))) throw refuseOperatorTrackFiles();
      executionMode = 'copy';
    }

    if ((applyPreview?.summary?.status ?? 'blocked') === 'blocked') {
      throw buildBlockedError(applyPreview.summary?.message ?? 'Import candidate is not ready for apply.');
    }

    const fileOperations = [];
    const summary = {
      appliedFileCount: 0,
      ...(trackSelection?.sharedDelivery ? { resumedDeliveryCount: 0 } : {}),
      failedFileCount: 0,
      notAttemptedCount: 0,
      skippedFileCount: 0,
      stagedFromSourceCount: 0,
      totalFiles: applyPreview.files.length,
      transcodePreflightBypassedCount: 0,
      transcodePreflightFailedCount: 0,
      transcodePreflightPassedCount: 0,
      transcodePreflightUnavailableCount: 0,
    };
    let operationPosition = Number.isInteger(operationPositionStart) && operationPositionStart >= 0
      ? operationPositionStart
      : 0;
    const preferHardlink = !trackSelection?.sharedDelivery && applyPreview?.preview?.library?.reusePolicy?.sameVolumeLinkMode === 'prefer_hardlink';

    function reserveOperationPosition() {
      operationPosition += 1;
      return operationPosition;
    }

    async function applyFilesystemMutation({
      destinationPath,
      destinationRoot,
      expectedSizeBytes,
      fallbackMode = null,
      file,
      removeSourceAfterSuccess,
      requestedMode,
      sourcePath,
      sourceRoot,
      startedAt,
      stepType,
    }) {
      const operationPositionForMutation = reserveOperationPosition();
      const intent = buildMutationIntent({
        destinationPath,
        expectedSizeBytes,
        file,
        operationPosition: operationPositionForMutation,
        removeSourceAfterSuccess,
        requestedMode,
        sourcePath,
        startedAt,
        stepType,
      });

      await onMutationIntentFn(intent);
      if (trackSelection?.sharedDelivery && operationRunId && expectedLease) {
        await progressService.assertDeliveryAuthority({ importCandidateId, applyPreview, operationRunId, expectedLease });
      }
      const currentSelection = await assertTrackScopeCurrent(importCandidateId, { applyPreview });
      if (trackSelection) {
        const binding = currentSelection?.bindings.find(entry => entry.fileId === file.fileId);
        if (!binding) throw refuseOperatorTrackFiles();
        assertOperatorTrackMedia({ track: binding.track, releaseMbid: currentSelection.releaseMbid,
          inspection: await mediaInspectionService.inspectSourceFile({ sourcePath }) });
      }
      if (applySafetyMode === 'safe_auto') await assertSafeAutoPolicyCurrent();
      if (trackSelection) await assertTrackScopeCurrent(importCandidateId, { applyPreview });

      const result = await resolvedMediaFilesystemService.applyExclusiveFileMutationPlan(
        resolvedMediaFilesystemService.createExclusiveFileMutationPlan({
          destinationPath,
          destinationRoot,
          fallbackMode,
          removeSourceAfterSuccess,
          requestedMode,
          sourcePath,
          sourceRoot,
        }),
      );

      return {
        intent,
        result,
      };
    }

    async function persistOperation({
      destinationPath,
      errorMessage = null,
      file,
      finishedAt = null,
      sourcePath,
      startedAt = null,
      position = null,
      status,
      stepType,
      transport = null,
    }) {
      if (!operationRunId || !importCandidateId || !file?.fileId) {
        return null;
      }

      const resolvedPosition = Number.isInteger(position) && position > 0
        ? position
        : operationPosition + 1;
      operationPosition = Math.max(operationPosition, resolvedPosition);

      return recordImportOperationFn({
        destinationPath,
        errorMessage,
        finishedAt,
        importCandidateFileId: file.fileId,
        importCandidateId,
        operationRunId,
        operationType: executionMode,
        position: resolvedPosition,
        sourcePath,
        startedAt,
        status,
        stepType,
        transport,
      });
    }

    if (applySafetyMode === 'safe_auto') {
      await assertSafeAutoApplyInputs({ applyPreview, statFn });
    }

    for (let index = 0; index < applyPreview.files.length; index += 1) {
      const file = applyPreview.files[index];

      if (delivered.has(file.fileId)) {
        const current = await assertTrackScopeCurrent(importCandidateId, { applyPreview });
        const rechecked = await recoveryService.resolveDelivered({ importCandidateId, files: applyPreview.files, selection: current });
        if (!rechecked.has(file.fileId)) throw refuseOperatorTrackFiles();
        fileOperations.push({ ...rechecked.get(file.fileId), transport: 'verified_delivery_resume', steps: [] });
        summary.appliedFileCount += 1; summary.resumedDeliveryCount += 1;
        continue;
      }

      if (file.status?.code === 'skipped') {
        const pendingStep = resolvePendingStep(file);
        const operation = buildSkippedOperation(file);
        const now = new Date().toISOString();
        summary.skippedFileCount += 1;
        await persistOperation({
          destinationPath: pendingStep.destinationPath,
          errorMessage: operation.errorMessage,
          file,
          finishedAt: now,
          sourcePath: pendingStep.sourcePath,
          startedAt: now,
          status: 'skipped',
          stepType: pendingStep.stepType,
        });
        fileOperations.push(operation);
        continue;
      }

      if (file.status?.code !== 'ready') {
        throw buildBlockedError(file.status?.message ?? 'Every file must be ready before import apply can begin.');
      }

      const operation = {
        ...(file.delivery ? { delivery: structuredClone(file.delivery) } : {}),
        fileId: file.fileId,
        filename: file.filename,
        libraryPath: file.libraryTarget?.path ?? null,
        sourcePath: file.sourceFile?.path ?? null,
        stagingPath: file.stagingTarget?.path ?? null,
        status: 'pending',
        steps: [],
        transcodeExecution: {
          mode: 'preflight_only',
          status: 'not_required',
          warnings: [],
        },
      };
      let currentStep = null;

      if (file.recovery?.confirmedStageIntent) {
        const intent = file.recovery.confirmedStageIntent;
        const finishedAt = new Date().toISOString();
        const recoveredStep = buildRecoveredMutationStep(intent);
        operation.steps.push(recoveredStep);
        summary.stagedFromSourceCount += 1;
        await persistOperation({
          destinationPath: intent.destinationPath,
          file,
          finishedAt,
          position: intent.operationPosition,
          sourcePath: intent.sourcePath,
          startedAt: intent.startedAt,
          status: 'applied',
          stepType: 'stage',
          transport: recoveredStep.transport,
        });
      }

      if (file.recovery?.confirmedFinalizeIntent) {
        const intent = file.recovery.confirmedFinalizeIntent;
        const finishedAt = new Date().toISOString();
        const recoveredStep = buildRecoveredMutationStep(intent);
        operation.steps.push(recoveredStep);
        operation.status = 'applied';
        operation.transport = recoveredStep.transport;
        summary.appliedFileCount += 1;
        await persistOperation({
          destinationPath: intent.destinationPath,
          file,
          finishedAt,
          position: intent.operationPosition,
          sourcePath: intent.sourcePath,
          startedAt: intent.startedAt,
          status: 'applied',
          stepType: 'finalize',
          transport: recoveredStep.transport,
        });
        fileOperations.push(operation);
        continue;
      }

      try {
        if (typeof mediaTranscodeExecutionService?.executeCandidate === 'function') {
          operation.transcodeExecution = await mediaTranscodeExecutionService.executeCandidate({
            sourcePath: file.sourceFile.path,
            transcodePlan: file.transcodePlan,
          });

          if (operation.transcodeExecution.status === 'preflight_passed') {
            summary.transcodePreflightPassedCount += 1;
          } else if (operation.transcodeExecution.status === 'preflight_failed') {
            summary.transcodePreflightFailedCount += 1;
          } else if (operation.transcodeExecution.status === 'tooling_unavailable') {
            summary.transcodePreflightUnavailableCount += 1;
          } else {
            summary.transcodePreflightBypassedCount += 1;
          }
        }

        if (!file.stagingTarget?.exists) {
          currentStep = {
            destinationPath: file.stagingTarget?.path ?? null,
            expectedSizeBytes: file.sourceFile?.sizeBytes ?? null,
            operationPosition: operationPosition + 1,
            removeSourceAfterSuccess: !trackSelection?.sharedDelivery,
            requestedMode: trackSelection?.sharedDelivery ? 'copy' : 'move',
            sourcePath: file.sourceFile?.path ?? null,
            startedAt: new Date().toISOString(),
            stepType: 'stage',
          };
          const { intent: stageIntent, result: stageMove } = await applyFilesystemMutation({
            destinationPath: file.stagingTarget.path,
            destinationRoot: applyPreview?.preview?.staging?.root,
            expectedSizeBytes: currentStep.expectedSizeBytes,
            file,
            removeSourceAfterSuccess: currentStep.removeSourceAfterSuccess,
            requestedMode: currentStep.requestedMode,
            sourcePath: file.sourceFile.path,
            sourceRoot: applyPreview?.preview?.source?.resolvedFolderPath,
            startedAt: currentStep.startedAt,
            stepType: currentStep.stepType,
          });
          const finishedAt = new Date().toISOString();
          summary.stagedFromSourceCount += 1;
          operation.steps.push({
            appliedMode: stageMove.appliedMode,
            destinationPath: file.stagingTarget.path,
            fallbackFromMode: stageMove.fallbackFromMode,
            fallbackReason: stageMove.fallbackReason,
            requestedMode: stageMove.requestedMode,
            sourcePath: file.sourceFile.path,
            status: 'applied',
            stepType: 'stage',
            transport: stageMove.transport,
            verification: stageMove.verification,
          });
          await persistOperation({
            destinationPath: file.stagingTarget.path,
            file,
            finishedAt,
            position: stageIntent.operationPosition,
            sourcePath: file.sourceFile.path,
            startedAt: currentStep.startedAt,
            status: 'applied',
            stepType: 'stage',
            transport: stageMove.transport,
          });
        }

        currentStep = {
          destinationPath: file.libraryTarget?.path ?? null,
          expectedSizeBytes: file.sourceFile?.sizeBytes ?? null,
          operationPosition: operationPosition + 1,
          removeSourceAfterSuccess: true,
          requestedMode: preferHardlink ? 'hardlink' : 'move',
          sourcePath: file.stagingTarget?.path ?? null,
          startedAt: new Date().toISOString(),
          stepType: 'finalize',
        };
        const { intent: finalizeIntent, result: finalizeMove } = await applyFilesystemMutation({
          destinationPath: file.libraryTarget.path,
          destinationRoot: file.delivery?.libraryRoot ?? applyPreview?.preview?.library?.root,
          expectedSizeBytes: currentStep.expectedSizeBytes,
          fallbackMode: preferHardlink ? 'move' : null,
          file,
          removeSourceAfterSuccess: currentStep.removeSourceAfterSuccess,
          requestedMode: currentStep.requestedMode,
          sourcePath: currentStep.sourcePath,
          sourceRoot: applyPreview?.preview?.staging?.root,
          startedAt: currentStep.startedAt,
          stepType: currentStep.stepType,
        });
        const finishedAt = new Date().toISOString();
        operation.steps.push({
          appliedMode: finalizeMove.appliedMode,
          destinationPath: file.libraryTarget.path,
          fallbackFromMode: finalizeMove.fallbackFromMode,
          fallbackReason: finalizeMove.fallbackReason,
          requestedMode: finalizeMove.requestedMode,
          sourcePath: currentStep.sourcePath,
          status: 'applied',
          stepType: 'finalize',
          transport: finalizeMove.transport,
          verification: finalizeMove.verification,
        });
        operation.status = 'applied';
        operation.transport = finalizeMove.transport;
        if (trackSelection) {
          const track = trackSelection.bindings.find(entry => entry.fileId === file.fileId).track;
          const beforeInspection = await fingerprintTrackFile(file.libraryTarget.path);
          assertOperatorTrackMedia({ track, releaseMbid: trackSelection.releaseMbid,
            inspection: await mediaInspectionService.inspectSourceFile({ sourcePath: file.libraryTarget.path }) });
          operation.verifiedTrack = structuredClone(track);
          operation.trackFileEvidence = await fingerprintTrackFile(file.libraryTarget.path);
          if (!isDeepStrictEqual(beforeInspection, operation.trackFileEvidence)) throw refuseOperatorTrackFiles();
          if (trackSelection.sharedDelivery && operationRunId && expectedLease) {
            await progressService.recordDelivery({ importCandidateId, operation, applyPreview, operationRunId, expectedLease });
          }
        }
        summary.appliedFileCount += 1;
        await persistOperation({
          destinationPath: file.libraryTarget.path,
          file,
          finishedAt,
          position: finalizeIntent.operationPosition,
          sourcePath: currentStep.sourcePath,
          startedAt: currentStep.startedAt,
          status: 'applied',
          stepType: 'finalize',
          transport: finalizeMove.transport,
        });
        fileOperations.push(operation);
      } catch (error) {
        summary.failedFileCount += 1;
        if (isFilesystemFailure(error)) {
          operation.filesystemFailure = buildFilesystemFailure(error, {
            operation: currentStep?.stepType === 'stage' ? 'import_file_stage'
              : currentStep?.stepType === 'finalize' ? 'import_file_finalize' : 'import_file_check',
            sourcePath: currentStep?.sourcePath ?? file.sourceFile?.path,
            destinationPath: currentStep?.destinationPath,
          });
        }
        operation.errorMessage = operation.filesystemFailure?.message
          ?? (error instanceof Error ? error.message : String(error));
        operation.status = 'failed';
        if (currentStep?.sourcePath && currentStep?.destinationPath) {
          await persistOperation({
            destinationPath: currentStep.destinationPath,
            errorMessage: operation.errorMessage,
            file,
            finishedAt: new Date().toISOString(),
            position: currentStep.operationPosition,
            sourcePath: currentStep.sourcePath,
            startedAt: currentStep.startedAt,
            status: 'failed',
            stepType: currentStep.stepType,
          });
        }
        fileOperations.push(operation);

        for (let remainingIndex = index + 1; remainingIndex < applyPreview.files.length; remainingIndex += 1) {
          summary.notAttemptedCount += 1;
          const remainingFile = applyPreview.files[remainingIndex];
          const notAttemptedOperation = buildNotAttemptedOperation(remainingFile);
          const pendingStep = resolvePendingStep(remainingFile);
          fileOperations.push(notAttemptedOperation);
          await persistOperation({
            destinationPath: pendingStep.destinationPath,
            errorMessage: notAttemptedOperation.errorMessage,
            file: remainingFile,
            finishedAt: new Date().toISOString(),
            sourcePath: pendingStep.sourcePath,
            startedAt: new Date().toISOString(),
            status: 'not_attempted',
            stepType: pendingStep.stepType,
          });
        }

        return {
          executionMode,
          fileOperations,
          summary,
          ...(trackSelection ? { operatorTrackScope: trackSelection.scope } : {}),
        };
      }
    }

    return {
      executionMode,
      fileOperations,
      summary,
      ...(trackSelection ? { operatorTrackScope: trackSelection.scope } : {}),
    };
  }

  return {
    applyImportCandidatePreview,
  };
}
