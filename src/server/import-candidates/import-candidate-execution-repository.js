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

import { createImportCandidateRunItemRepository } from './import-candidate-run-item-repository.js';
import { getPool } from '../database.js';
import { DEFAULT_AUTO_SELECTION_REASON } from './import-candidate-auto-selection-service.js';
import { isUnresolvedPreProviderPreparation } from './import-execution-pre-provider-policy.js';
import { writableExecutionRunSql } from './import-execution-origin-sql.js';

const importExecutionRunItemRepository = createImportCandidateRunItemRepository({
  snapshotColumn: 'planning_snapshot',
  tableName: 'import_execution_run_items',
});

export async function listImportExecutionRunItems(operationRunId, queryable) {
  const items = await importExecutionRunItemRepository.listRunItems(operationRunId, queryable);
  return items.map((item) => ({
    ...item,
    planningSnapshot: item.snapshot,
  }));
}

export async function replaceImportExecutionRunItems(operationRunId, items, queryable) {
  const storedItems = await importExecutionRunItemRepository.replaceRunItems(operationRunId, items.map((item) => ({
    ...item,
    snapshot: item.planningSnapshot,
  })), queryable);
  return storedItems.map((item) => ({
    ...item,
    planningSnapshot: item.snapshot,
  }));
}

export async function updateImportExecutionRunItem({
  importCandidateId,
  itemStatus,
  operationRunId,
  planningSnapshot,
  statusMessage,
}, queryable) {
  const item = await importExecutionRunItemRepository.updateRunItem({
    importCandidateId,
    itemStatus,
    operationRunId,
    snapshot: planningSnapshot,
    statusMessage,
    expectedAttemptId: planningSnapshot?.execution?.handoff?.attempt?.attemptId ?? null,
    expectedAdoptionId: planningSnapshot?.execution?.handoff?.adoption?.adoptionId ?? null,
    expectedOriginResolutionId: planningSnapshot?.execution?.handoff?.originResolution?.resolutionId ?? null,
    expectedPreProviderEpoch: Object.hasOwn(planningSnapshot?.execution?.handoff ?? {}, 'preProviderEpoch')
      ? JSON.stringify(planningSnapshot.execution.handoff.preProviderEpoch) : null,
  }, queryable);

  return item ? {
    ...item,
    planningSnapshot: item.snapshot,
  } : null;
}

export async function recordImportExecutionAcceptedObservation({ importCandidateId, operationRunId, observation }, queryable) {
  await (queryable ?? getPool()).query(`UPDATE import_execution_run_items SET planning_snapshot=jsonb_set(planning_snapshot,
    '{execution,acceptedCandidateObservation}',$3::jsonb),updated_at=NOW() WHERE operation_run_id=$1::uuid AND import_candidate_id=$2::uuid
    AND EXISTS(SELECT 1 FROM operation_runs parent WHERE parent.id=operation_run_id AND ${writableExecutionRunSql('parent')})`,
  [operationRunId, importCandidateId, JSON.stringify(observation)]);
}

/**
 * Finds the latest selected candidate whose prior slskd enqueue POST reached
 * the durable handoff checkpoint but never reached a durable confirmation.
 * A new run must not resend an uncertain POST. The pinned legacy endpoint has
 * no caller ID; newer provider batch APIs require separate capability controls.
 */
export async function findUnconfirmedImportExecutionHandoff(queryable) {
  const db = queryable ?? getPool();
  const result = await db.query(
    `
      SELECT
        items.import_candidate_id,
        items.operation_run_id,
        items.updated_at,items.item_status,items.planning_snapshot,runs.summary,runs.status
      FROM import_execution_run_items AS items
      INNER JOIN operation_runs runs ON runs.id=items.operation_run_id
      INNER JOIN import_candidates AS candidates
        ON candidates.id = items.import_candidate_id
      WHERE candidates.status = 'selected'
        AND ((items.item_status = 'awaiting_confirmation'
          AND items.planning_snapshot #>> '{execution,handoff,state}' IS DISTINCT FROM 'not_dispatched')
          OR items.planning_snapshot #>> '{execution,handoff,state}' IN ('dispatching','awaiting_confirmation')
          OR items.planning_snapshot #> '{execution,handoff,adoption,originalUncertainty}'='true'::jsonb
          OR COALESCE(items.planning_snapshot #> '{execution,handoff}','{}'::jsonb) ? 'preProviderEpoch'
          OR runs.summary ? 'downloadPreparationClosure')
      ORDER BY items.updated_at DESC, items.id DESC
    `,
  );

  const row = result.rows.find((entry) => {
    const execution = entry.planning_snapshot?.execution;
    return isUnresolvedPreProviderPreparation({ run: { id: entry.operation_run_id, summary: entry.summary, status: entry.status },
      item: { operationRunId: entry.operation_run_id, importCandidateId: entry.import_candidate_id,
        itemStatus: entry.item_status, planningSnapshot: entry.planning_snapshot } })
      || (entry.item_status === 'awaiting_confirmation' && execution?.handoff?.state !== 'not_dispatched')
      || ['dispatching', 'awaiting_confirmation'].includes(execution?.handoff?.state)
      || execution?.handoff?.adoption?.originalUncertainty === true;
  }) ?? null;
  return row ? {
    importCandidateId: row.import_candidate_id,
    operationRunId: row.operation_run_id,
    updatedAt: row.updated_at?.toISOString?.() ?? row.updated_at ?? null,
  } : null;
}

/**
 * Finds the oldest automatic choice whose download was never started, for
 * example because another download was just being handed over. Choices made by
 * hand wait for that person. Albums that arrived another way or that nobody
 * wants any more are left alone. A new choice is still being started by its
 * own search, so it only counts as waiting after a moment.
 */
export async function findWaitingAutomaticDownload(queryable) {
  const result = await (queryable ?? getPool()).query(`SELECT candidates.id, candidates.source_search_id
    FROM import_candidates AS candidates
    JOIN LATERAL (SELECT reason, occurred_at FROM import_candidate_events AS events
      WHERE events.import_candidate_id = candidates.id AND events.new_status = 'selected'
      ORDER BY events.occurred_at DESC LIMIT 1) AS choice ON choice.reason = $1 AND choice.occurred_at < NOW() - INTERVAL '30 seconds'
    CROSS JOIN LATERAL (SELECT COALESCE(candidates.normalized_payload #>> '{discoveryScope,metadataReleaseId}',
      candidates.normalized_payload #>> '{requestOwnership,metadataReleaseId}') AS release_id) AS album
    WHERE candidates.status = 'selected'
      AND NOT EXISTS (SELECT 1 FROM import_execution_run_items AS items WHERE items.import_candidate_id = candidates.id)
      AND NOT EXISTS (SELECT 1 FROM operation_runs AS runs WHERE runs.operation_type = 'import_candidate_execution_planning'
        AND runs.summary->>'selectedCandidateId' = candidates.id::text)
      AND NOT EXISTS (SELECT 1 FROM import_candidates AS others WHERE others.id <> candidates.id
        AND (others.status IN ('downloading', 'import_pending') OR (others.status = 'applied' AND others.updated_at >= choice.occurred_at))
        AND album.release_id IN (others.normalized_payload #>> '{discoveryScope,metadataReleaseId}', others.normalized_payload #>> '{requestOwnership,metadataReleaseId}'))
      AND NOT EXISTS (SELECT 1 FROM library_release_reconciliations AS owned
        WHERE owned.metadata_release_id::text = album.release_id AND owned.reconciliation_status IN ('complete', 'duplicate'))
      AND (EXISTS (SELECT 1 FROM library_wanted_releases AS wanted WHERE wanted.metadata_release_id::text = album.release_id)
        OR EXISTS (SELECT 1 FROM media_requests AS requests WHERE requests.request_state = 'needs_fetch'
          AND CASE WHEN album.release_id IS NULL
            THEN requests.id::text = candidates.normalized_payload #>> '{requestOwnership,sourceMediaRequestId}'
            ELSE requests.matched_metadata_release_id::text = album.release_id END))
    ORDER BY choice.occurred_at, candidates.id
    LIMIT 1`, [DEFAULT_AUTO_SELECTION_REASON]);
  const row = result.rows[0];
  return row ? { importCandidateId: row.id, sourceSearchId: row.source_search_id } : null;
}

export async function upsertImportExecutionRunItem({
  importCandidateId,
  itemStatus,
  operationRunId,
  planningSnapshot,
  position,
  statusMessage,
}, queryable) {
  const item = await importExecutionRunItemRepository.upsertRunItem({
    importCandidateId,
    itemStatus,
    operationRunId,
    position,
    snapshot: planningSnapshot,
    statusMessage,
    preserveExisting: true,
  }, queryable);

  return item ? {
    ...item,
    planningSnapshot: item.snapshot,
  } : null;
}

/** Initializers preserve any checkpoint another worker already committed. */
export async function initializeImportExecutionRunItems(operationRunId, items, queryable) {
  const stored = [];
  for (const item of items) {
    const inserted = await upsertImportExecutionRunItem({ ...item, operationRunId }, queryable);
    if (inserted) stored.push(inserted);
  }
  return stored;
}
