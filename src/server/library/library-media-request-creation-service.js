/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import { recordAuditEvent } from '../audit.js';
import { createApiError } from '../auth.js';
import { createAppUserService } from '../app-user-service.js';
import { lockAppUserEligibility } from '../app-user-eligibility-lock-store.js';
import { buildMediaRequestTargetEligibility } from '../media-request-target-eligibility.js';
import { createDatabaseTransactionRunner } from '../database-transaction-service.js';
import { normalizeExternalMediaSource } from './external-media-source-parser.js';
import { createLibraryMediaRequestOverlapStore } from './library-media-request-overlap-store.js';
import { createLibraryMediaRequestStore } from './library-media-request-store.js';

function publishOptionalEffect(callback, payload) {
  if (typeof callback !== 'function') return;
  try {
    void Promise.resolve(callback(payload)).catch(() => {});
  } catch {
    // Optional publication cannot change the result of a committed request.
  }
}

function canSearch(request) {
  return request.requestState === 'needs_fetch' && Boolean(request.matchedMetadataReleaseId);
}

export function createLibraryMediaRequestCreationService({
  externalIntakeService = null,
  getAppUserById = createAppUserService().getAppUserById,
  mediaRequestStore = createLibraryMediaRequestStore(),
  onRequestCreatedFn = null,
  onSearchNeededFn = null,
  recordActivityEventFn = null,
  recordAuditEventFn = recordAuditEvent,
  requestOverlapStore = createLibraryMediaRequestOverlapStore(),
  withRequestTransaction = createDatabaseTransactionRunner(),
} = {}) {
  function buildAuditContext({ entityId, request, requestMetadata }) {
    return {
      actorType: 'app_user',
      actorUserId: request.requestedByUserId,
      entityId,
      entityType: 'media_request',
      ipAddress: requestMetadata?.ipAddress ?? null,
      userAgent: requestMetadata?.userAgent ?? null,
    };
  }

  /**
   * One album is one download. Picks the shared edition, finds people who
   * already asked, and repairs their request when it could not move.
   */
  async function resolveAlbumOverlap({ queryable, request, requestMetadata, targetUserIds }) {
    const album = { artistName: request.artistName, metadataReleaseGroupId: request.matchedMetadataReleaseGroupId ?? null,
      queryable, releaseTitle: request.releaseTitle };
    await requestOverlapStore.lockAlbum(album);
    const edition = request.matchedMetadataReleaseId
      ? await requestOverlapStore.resolveEdition({ ...album, metadataReleaseId: request.matchedMetadataReleaseId }) : null;
    const existing = await requestOverlapStore.listOwnRequests({ ...album, targetUserIds,
      musicbrainzReleaseIds: [request.evidence?.requestedMusicbrainzReleaseId, request.musicbrainzReleaseId].filter(Boolean) });
    if (!edition) return { existing, repaired: [], request };

    const evidence = {
      ...request.evidence,
      albumEditionReason: edition.reason,
      matchedReleaseId: edition.metadataReleaseId,
      ...(edition.linkedRequestId ? { dedupLinkedToRequestId: edition.linkedRequestId, dedupMatchMethod: 'musicbrainz_release_group_id' } : {}),
    };
    const shared = { linkedRequestId: edition.linkedRequestId, matchedMetadataReleaseGroupId: request.matchedMetadataReleaseGroupId,
      matchedMetadataReleaseId: edition.metadataReleaseId, musicbrainzReleaseId: edition.musicbrainzReleaseId, requestState: edition.requestState };
    if (edition.linkedRequestId) {
      await requestOverlapStore.releaseFinishedLinks({ linkedRequestId: edition.linkedRequestId, queryable, targetUserIds });
    }
    const repaired = existing.filter((own) => !own.attached || own.requestState !== edition.requestState);
    for (const own of repaired) {
      await mediaRequestStore.repairMediaRequest({ ...shared, evidencePatch: { ...evidence, repairedAt: new Date().toISOString() },
        mediaRequestId: own.id, queryable });
      await recordAuditEventFn({
        ...buildAuditContext({ entityId: own.id, request, requestMetadata }),
        details: { previousState: own.requestState, requestId: own.id, requestState: edition.requestState },
        eventType: 'media_request_repaired',
        summary: `Repaired music request as ${edition.requestState} after it was asked for again`,
      }, queryable);
    }
    return { existing, repaired, request: { ...request, ...shared, evidence } };
  }

  async function createRequestFamily({ request: preparedRequest, targetUserIds: requestedTargetUserIds, ineligible = null, requestMetadata = null }) {
    let request = preparedRequest;
    let targetUserIds = requestedTargetUserIds;
    const normalizedSource = request.requestKind === 'external_url'
      && request.requestState === 'needs_fetch' && request.sourceUrl
      ? normalizeExternalMediaSource(request.sourceUrl)
      : null;

    const committed = await withRequestTransaction(async (queryable) => {
      // Previews can become stale while metadata is prepared. Hold every chosen
      // recipient guard in canonical UUID order, then recheck the whole family
      // before creating requests, history, audit records, or provider jobs.
      await lockAppUserEligibility({ userIds: targetUserIds, queryable });
      const usernames = new Map();
      for (const userId of targetUserIds) {
        const target = await getAppUserById({ userId, queryable });
        if (!buildMediaRequestTargetEligibility(target).eligible) {
          throw createApiError(409, 'media_request_target_ineligible', 'A selected request target is no longer eligible. Refresh users before trying again.');
        }
        usernames.set(userId, target.username ?? null);
      }
      let alreadyRequested = [];
      if (request.requestKind === 'release') {
        const overlap = await resolveAlbumOverlap({ queryable, request, requestMetadata, targetUserIds });
        request = overlap.request;
        alreadyRequested = overlap.existing.map((own) => ({ id: own.requestedForUserId, username: usernames.get(own.requestedForUserId) ?? null }));
        targetUserIds = targetUserIds.filter((userId) => !alreadyRequested.some(({ id }) => id === userId));
        if (targetUserIds.length === 0) {
          const parent = await mediaRequestStore.getMediaRequestById({ mediaRequestId: overlap.existing[0].id, queryable });
          return { alreadyRequested, children: [], created: false, linked: false, parent, searchNeeded: overlap.repaired.length > 0 && canSearch(request) };
        }
      }
      let linkedRequestId = request.linkedRequestId ?? null;
      let evidence = request.evidence;
      if (request.requestState !== 'already_exists' && request.requestKind !== 'external_url'
        && !(request.requestKind === 'release' && request.matchedMetadataReleaseId)) {
        const existing = await mediaRequestStore.findActiveDuplicateRequest({
          artistName: request.artistName,
          excludeRequestedForUserId: targetUserIds[0],
          musicbrainzReleaseId: request.musicbrainzReleaseId,
          queryable,
          releaseTitle: request.releaseTitle,
        });
        if (existing && await requestOverlapStore.canLink({ linkedRequestId: existing.id, queryable, targetUserIds })) {
          linkedRequestId = existing.id;
          evidence = {
            ...evidence,
            dedupLinkedToRequestId: existing.id,
            dedupMatchMethod: request.musicbrainzReleaseId ? 'musicbrainz_release_id' : 'artist_title_text',
          };
        }
      }

      const parent = await mediaRequestStore.createMediaRequest({
        ...request,
        evidence,
        linkedRequestId,
        queryable,
        requestedForUserId: targetUserIds[0],
      });
      const children = targetUserIds.length > 1
        ? await mediaRequestStore.createFanOutChildRequests({
          linkedRequestId,
          parentRequest: parent,
          queryable,
          targetUserIds: targetUserIds.slice(1),
        })
        : [];

      if (children.length !== targetUserIds.length - 1) {
        throw new Error('Music request creation did not persist every eligible target');
      }
      if (children.length > 0) {
        await mediaRequestStore.updateFanOutChildCount({
          childCount: children.length,
          mediaRequestId: parent.id,
          queryable,
        });
      }

      const auditContext = buildAuditContext({ entityId: parent.id, request, requestMetadata });

      await recordAuditEventFn({
        ...auditContext,
        details: {
          delegated: targetUserIds[0] !== request.requestedByUserId,
          fanOutChildCount: children.length,
          fanOutParentId: null,
          linked: Boolean(linkedRequestId),
          linkedToRequestId: linkedRequestId,
          requestId: parent.id,
          requestKind: parent.requestKind,
          requestState: parent.requestState,
          requestedForUserId: targetUserIds[0],
        },
        eventType: 'media_request_created',
        summary: `Created ${parent.requestKind} music request as ${parent.requestState}${linkedRequestId ? ' (linked to existing request)' : ''}`,
      }, queryable);
      if (children.length > 0) {
        await recordAuditEventFn({
          ...auditContext,
          details: {
            fanOutChildCount: children.length,
            ineligibleCount: ineligible?.length ?? 0,
            parentRequestId: parent.id,
            targetUserCount: targetUserIds.length,
          },
          eventType: 'media_request_fan_out_created',
          summary: `Created fan-out media request for ${targetUserIds.length} users (${children.length} children)`,
        }, queryable);
      }

      // Every target owns its planning intent. Workers discover these jobs only
      // after COMMIT; no provider execution occurs inside the transaction.
      if (normalizedSource && externalIntakeService?.queueExternalMediaRequestPlanning) {
        for (const targetRequest of [parent, ...children]) {
          await externalIntakeService.queueExternalMediaRequestPlanning({
            mediaRequestId: targetRequest.id,
            normalizedSource,
            queryable,
            requestMetadata,
            triggerSource: 'request_submit',
            triggeredByUserId: request.requestedByUserId,
          });
        }
      }
      return { alreadyRequested, children, created: true, linked: Boolean(linkedRequestId), parent, searchNeeded: canSearch(request) };
    });

    if (committed.searchNeeded) publishOptionalEffect(onSearchNeededFn);
    for (const created of committed.created ? [committed.parent, ...committed.children] : []) {
      publishOptionalEffect(recordActivityEventFn, {
        actorUserId: request.requestedByUserId,
        entityArtist: request.artistName ?? null,
        entityId: created.id,
        entityTitle: request.releaseTitle ?? request.artistName ?? null,
        entityType: 'media_request',
        eventType: 'request_created',
      });
    }
    if (committed.created) {
      publishOptionalEffect(onRequestCreatedFn, {
        actorUserId: request.requestedByUserId,
        artistName: request.artistName ?? null,
        releaseTitle: request.releaseTitle ?? null,
        requestKind: request.requestKind,
      });
    }

    return {
      ...committed.parent,
      ...(committed.created ? {} : { alreadyRequested: true }),
      fanOutChildCount: committed.children.length,
      linked: committed.linked,
      ...(ineligible === null ? {} : {
        fanOut: {
          childCount: committed.children.length,
          children: committed.children.map((child) => child.id),
          ineligible,
          ...(committed.alreadyRequested.length > 0 ? { alreadyRequested: committed.alreadyRequested } : {}),
          totalTargets: targetUserIds.length,
        },
      }),
    };
  }

  return { createRequestFamily };
}
