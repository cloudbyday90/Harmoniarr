import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { after, before, suite, test } from 'node:test';
import { relative } from 'node:path';
import { operationRunRegistry } from '../../src/shared/operation-run-descriptors.js';
import { createIntegrationAppRuntime } from '../../testing/integration/app-runtime.js';
import { bootstrapAdminSession } from '../../testing/integration/auth-helpers.js';
import { createSessionHttpClient } from '../../testing/server/http-session-client.js';
import {
  acquireIntegrationLock,
  createBackupExport,
  getBackupExportById,
  getBackupRestorePreview,
  listBackupExports,
  releaseIntegrationLock,
  startBackupRestoreApply,
} from '../../testing/integration/recovery-helpers.js';
import { resolveIntegrationTestRuntimeConfig } from '../../testing/integration/runtime-config.js';
import {
  isSkippableIntegrationRuntimeError,
  toIntegrationRuntimeUnavailableReason,
} from '../../testing/integration/runtime-availability.js';

const integrationRuntimeConfig = resolveIntegrationTestRuntimeConfig();
let integrationRuntime;
let runtimeUnavailableReason = null;

function getSetCookieHeaders(response) {
  if (typeof response.headers.getSetCookie === 'function') {
    return response.headers.getSetCookie();
  }

  const setCookie = response.headers.get('set-cookie');
  return setCookie ? [setCookie] : [];
}

suite('integration auth, settings, and recovery routes', () => {
  before(async () => {
    try {
      integrationRuntime = await createIntegrationAppRuntime({
        config: integrationRuntimeConfig,
      });
      runtimeUnavailableReason = null;
    } catch (error) {
      if (!isSkippableIntegrationRuntimeError(error)) {
        throw error;
      }

      runtimeUnavailableReason = toIntegrationRuntimeUnavailableReason(error);
    }
  }, {
    timeout: integrationRuntimeConfig.suiteSetupTimeoutMs,
  });

  after(async () => {
    await integrationRuntime?.cleanup();
  }, {
    timeout: integrationRuntimeConfig.suiteTeardownTimeoutMs,
  });

  test('bootstrap, login, refresh, and logout work against a real temporary PostgreSQL database', {
    timeout: integrationRuntimeConfig.scenarioTimeoutMs,
  }, async (t) => {
    if (runtimeUnavailableReason) {
      t.skip(runtimeUnavailableReason);
      return;
    }

    await integrationRuntime.runScenario(async ({ client, getPoolFn, postgresSource }) => {
      assert.match(postgresSource, /^(external_postgres|testcontainer_postgres)$/);

      const bootstrapStatus = await client.requestJson('/api/v1/bootstrap/status');
      assert.equal(bootstrapStatus.response.status, 200);
      assert.equal(bootstrapStatus.payload.bootstrapRequired, true);

      const bootstrapResponse = await bootstrapAdminSession(client);
      assert.equal(bootstrapResponse.response.status, 201);
      assert.equal(bootstrapResponse.payload.ok, true);
      assert.equal(bootstrapResponse.payload.user.username, 'admin');
      assert.equal(client.getCsrfToken(), bootstrapResponse.payload.csrfToken);

      const logoutAfterBootstrap = await client.requestJson('/api/v1/auth/logout', {
        csrf: true,
        method: 'POST',
      });
      assert.equal(logoutAfterBootstrap.response.status, 200);
      assert.equal(logoutAfterBootstrap.payload.ok, true);

      const loginResponse = await client.requestJson('/api/v1/auth/login', {
        json: {
          password: 'IntegrationPass123!',
          username: 'admin',
        },
        method: 'POST',
      });
      assert.equal(loginResponse.response.status, 200);
      assert.equal(loginResponse.payload.user.username, 'admin');
      const loginCsrfToken = loginResponse.payload.csrfToken;

      const refreshResponse = await client.requestJson('/api/v1/auth/refresh', {
        method: 'POST',
      });
      assert.equal(refreshResponse.response.status, 200);
      assert.equal(refreshResponse.payload.user.username, 'admin');
      assert.notEqual(refreshResponse.payload.csrfToken, loginCsrfToken);

      const activeSession = await client.requestJson('/api/v1/auth/session');
      assert.equal(activeSession.response.status, 200);
      assert.equal(activeSession.payload.bootstrapRequired, false);
      assert.equal(activeSession.payload.user.username, 'admin');

      const finalLogout = await client.requestJson('/api/v1/auth/logout', {
        csrf: true,
        method: 'POST',
      });
      assert.equal(finalLogout.response.status, 200);

      const sessionAfterLogout = await client.requestJson('/api/v1/auth/session');
      assert.equal(sessionAfterLogout.response.status, 200);
      assert.equal(sessionAfterLogout.payload.user, null);

      const refreshTokenRows = await getPoolFn().query(`
        SELECT revoked_reason, replaced_by_refresh_token_id IS NOT NULL AS was_rotated
        FROM refresh_tokens
        ORDER BY issued_at ASC
      `);

      assert.equal(refreshTokenRows.rows.length, 3);
      assert.deepEqual(
        refreshTokenRows.rows.map((row) => ({
          revokedReason: row.revoked_reason,
          wasRotated: row.was_rotated,
        })),
        [
          { revokedReason: 'logout', wasRotated: false },
          { revokedReason: 'rotated', wasRotated: true },
          { revokedReason: 'logout', wasRotated: false },
        ],
      );
    }, {
      scenarioName: 'auth_lifecycle',
    });
  });

  test('authenticated settings reads and writes persist through the shared settings service', {
    timeout: integrationRuntimeConfig.scenarioTimeoutMs,
  }, async (t) => {
    if (runtimeUnavailableReason) {
      t.skip(runtimeUnavailableReason);
      return;
    }

    await integrationRuntime.runScenario(async ({ client, getPoolFn }) => {
      const unauthenticatedRead = await client.requestJson('/api/v1/settings');
      assert.equal(unauthenticatedRead.response.status, 401);
      assert.equal(unauthenticatedRead.payload.error.code, 'auth_required');

      await bootstrapAdminSession(client);

      const settingsRead = await client.requestJson('/api/v1/settings');
      assert.equal(settingsRead.response.status, 200);
      assert.equal(settingsRead.payload.ok, true);
      assert.equal(settingsRead.payload.settings.library.discoveryBatchSize, 5);

      const settingsUpdate = await client.requestJson('/api/v1/settings', {
        csrf: true,
        json: {
          library: {
            discoveryBatchSize: 8,
          },
          providers: {
            requestTimeoutMs: 20000,
          },
        },
        method: 'PUT',
      });

      assert.equal(settingsUpdate.response.status, 200);
      assert.equal(settingsUpdate.payload.ok, true);
      assert.equal(settingsUpdate.payload.settings.library.discoveryBatchSize, 8);
      assert.equal(settingsUpdate.payload.settings.providers.requestTimeoutMs, 20000);
      assert.deepEqual(
        settingsUpdate.payload.updates.map((update) => `${update.namespace}.${update.settingKey}`),
        ['library.discoveryBatchSize', 'providers.requestTimeoutMs'],
      );

      const persistedRead = await client.requestJson('/api/v1/settings');
      assert.equal(persistedRead.response.status, 200);
      assert.equal(persistedRead.payload.settings.library.discoveryBatchSize, 8);
      assert.equal(persistedRead.payload.settings.providers.requestTimeoutMs, 20000);

      const persistedRows = await getPoolFn().query(`
        SELECT namespace, setting_key
        FROM app_settings
        ORDER BY namespace ASC, setting_key ASC
      `);

      assert.deepEqual(
        persistedRows.rows.map((row) => `${row.namespace}.${row.setting_key}`),
        ['library.discoveryBatchSize', 'providers.requestTimeoutMs'],
      );
    }, {
      scenarioName: 'settings_read_write',
    });
  });

  test('admin-issued claim codes complete through the public auth route and require a fresh login afterward', {
    timeout: integrationRuntimeConfig.scenarioTimeoutMs,
  }, async (t) => {
    if (runtimeUnavailableReason) {
      t.skip(runtimeUnavailableReason);
      return;
    }

    await integrationRuntime.runScenario(async ({ baseUrl, client, getPoolFn }) => {
      await bootstrapAdminSession(client);
      const publicClient = createSessionHttpClient(baseUrl, {
        requestTimeoutMs: integrationRuntimeConfig.httpRequestTimeoutMs,
      });

      const createUserResponse = await client.requestJson('/api/v1/users', {
        csrf: true,
        json: {
          password: 'TempClaimPass123!',
          role: 'requester',
          username: 'claimuser',
        },
        method: 'POST',
      });
      assert.equal(createUserResponse.response.status, 201);
      const claimUserId = createUserResponse.payload.user.id;

      const claimCodeResponse = await client.requestJson(`/api/v1/users/${claimUserId}/claim-code`, {
        csrf: true,
        json: {
          ttlMinutes: 30,
        },
        method: 'POST',
      });
      assert.equal(claimCodeResponse.response.status, 201);
      assert.equal(claimCodeResponse.payload.ok, true);
      assert.equal(claimCodeResponse.payload.user.username, 'claimuser');
      assert.match(claimCodeResponse.payload.claimCode, /^HCLM-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);

      const claimCompleteResponse = await publicClient.requestJson('/api/v1/auth/claim', {
        csrf: false,
        json: {
          claimCode: claimCodeResponse.payload.claimCode,
          password: 'ClaimedPass123!',
          username: 'claimuser',
        },
        method: 'POST',
      });
      assert.equal(claimCompleteResponse.response.status, 201);
      assert.equal(claimCompleteResponse.payload.ok, true);
      assert.equal(claimCompleteResponse.payload.requiresLogin, true);
      assert.equal(claimCompleteResponse.payload.username, 'claimuser');
      assert.deepEqual(getSetCookieHeaders(claimCompleteResponse.response), []);
      assert.equal(publicClient.getCookieHeader(), '');

      const publicSessionAfterClaim = await publicClient.requestJson('/api/v1/auth/session');
      assert.equal(publicSessionAfterClaim.response.status, 200);
      assert.equal(publicSessionAfterClaim.payload.user, null);

      const oldPasswordLoginResponse = await publicClient.requestJson('/api/v1/auth/login', {
        json: {
          password: 'TempClaimPass123!',
          username: 'claimuser',
        },
        method: 'POST',
      });
      assert.equal(oldPasswordLoginResponse.response.status, 401);
      assert.equal(oldPasswordLoginResponse.payload.error.code, 'invalid_credentials');

      const claimedLoginResponse = await publicClient.requestJson('/api/v1/auth/login', {
        json: {
          password: 'ClaimedPass123!',
          username: 'claimuser',
        },
        method: 'POST',
      });
      assert.equal(claimedLoginResponse.response.status, 200);
      assert.equal(claimedLoginResponse.payload.user.username, 'claimuser');
      assert.equal(claimedLoginResponse.payload.user.mustChangePassword, false);

      const claimedSessionResponse = await publicClient.requestJson('/api/v1/auth/session');
      assert.equal(claimedSessionResponse.response.status, 200);
      assert.equal(claimedSessionResponse.payload.user.username, 'claimuser');
      assert.equal(claimedSessionResponse.payload.user.mustChangePassword, false);

      const claimedUserRows = await getPoolFn().query(
        `
          SELECT must_change_password, password_changed_at
          FROM app_users
          WHERE id = $1
        `,
        [claimUserId],
      );
      assert.equal(claimedUserRows.rows[0]?.must_change_password, false);
      assert.ok(claimedUserRows.rows[0]?.password_changed_at);

      const claimRows = await getPoolFn().query(
        `
          SELECT consumed_at, revoked_at
          FROM app_user_claim_codes
          WHERE app_user_id = $1
          ORDER BY created_at DESC
          LIMIT 1
        `,
        [claimUserId],
      );
      assert.ok(claimRows.rows[0]?.consumed_at);
      assert.equal(claimRows.rows[0]?.revoked_at, null);

      const auditRows = await getPoolFn().query(
        `
          SELECT event_type
          FROM audit_events
          WHERE entity_id = $1
            AND event_type IN ('app_user_claim_code_issued', 'app_user_claim_completed')
          ORDER BY occurred_at ASC, created_at ASC
        `,
        [claimUserId],
      );
      assert.deepEqual(
        auditRows.rows.map((row) => row.event_type),
        ['app_user_claim_code_issued', 'app_user_claim_completed'],
      );
    }, {
      scenarioName: 'auth_claim_lifecycle',
    });
  });

  test('backup export, restore preview, and restore apply honor maintenance-lock readiness through the real recovery routes', {
    timeout: integrationRuntimeConfig.scenarioTimeoutMs,
  }, async (t) => {
    if (runtimeUnavailableReason) {
      t.skip(runtimeUnavailableReason);
      return;
    }

    await integrationRuntime.runScenario(async ({ backupsDir, client, getPoolFn }) => {
      await bootstrapAdminSession(client);

      const backedUpSettings = {
        library: {
          discoveryBatchSize: 8,
        },
        providers: {
          requestTimeoutMs: 21000,
        },
      };
      const mutatedSettings = {
        library: {
          discoveryBatchSize: 3,
        },
        providers: {
          requestTimeoutMs: 12000,
        },
      };

      const seedSettingsResponse = await client.requestJson('/api/v1/settings', {
        csrf: true,
        json: backedUpSettings,
        method: 'PUT',
      });
      assert.equal(seedSettingsResponse.response.status, 200);
      assert.equal(seedSettingsResponse.payload.settings.library.discoveryBatchSize, 8);
      assert.equal(seedSettingsResponse.payload.settings.providers.requestTimeoutMs, 21000);

      const backupCreateResponse = await createBackupExport(client, {
        idempotencyKey: 'integration-backup-export-create-1',
      });
      assert.equal(backupCreateResponse.response.status, 202);
      assert.equal(backupCreateResponse.payload.ok, true);
      assert.equal(backupCreateResponse.payload.accepted, true);

      const backupArtifactId = backupCreateResponse.payload.backupArtifact.id;
      const expectedPayloadSha256 = backupCreateResponse.payload.backupArtifact.payloadSha256;

      assert.ok(backupArtifactId);
      assert.ok(expectedPayloadSha256);

      const storedBackupResult = await getPoolFn().query(
        'SELECT storage_path FROM backup_artifacts WHERE id = $1',
        [backupArtifactId],
      );
      const storagePath = storedBackupResult.rows[0]?.storage_path;
      const relativeStoragePath = relative(backupsDir, storagePath ?? '');

      assert.ok(storagePath);
      assert.equal(relativeStoragePath, backupCreateResponse.payload.backupArtifact.filename);
      await access(storagePath);

      const backupListResponse = await listBackupExports(client, { limit: 5 });
      assert.equal(backupListResponse.response.status, 200);
      assert.equal(backupListResponse.payload.ok, true);
      assert.equal(backupListResponse.payload.backupArtifacts.length, 1);
      assert.equal(backupListResponse.payload.backupArtifacts[0].id, backupArtifactId);

      const backupDetailResponse = await getBackupExportById(client, backupArtifactId);
      assert.equal(backupDetailResponse.response.status, 200);
      assert.equal(backupDetailResponse.payload.ok, true);
      assert.equal(backupDetailResponse.payload.backupArtifact.id, backupArtifactId);
      assert.equal(backupDetailResponse.payload.backupArtifact.payloadSha256, expectedPayloadSha256);

      const mutateSettingsResponse = await client.requestJson('/api/v1/settings', {
        csrf: true,
        json: mutatedSettings,
        method: 'PUT',
      });
      assert.equal(mutateSettingsResponse.response.status, 200);
      assert.equal(mutateSettingsResponse.payload.settings.library.discoveryBatchSize, 3);
      assert.equal(mutateSettingsResponse.payload.settings.providers.requestTimeoutMs, 12000);

      const initialPreviewResponse = await getBackupRestorePreview(client, backupArtifactId);
      assert.equal(initialPreviewResponse.response.status, 200);
      assert.equal(initialPreviewResponse.payload.ok, true);
      assert.equal(initialPreviewResponse.payload.backupArtifact.id, backupArtifactId);
      assert.equal(initialPreviewResponse.payload.canApplyRestore, true);
      assert.equal(initialPreviewResponse.payload.restoreReadiness.blockedByLock, false);
      assert.equal(initialPreviewResponse.payload.integrity.expectedPayloadSha256, expectedPayloadSha256);
      assert.equal(initialPreviewResponse.payload.integrity.actualPayloadSha256, expectedPayloadSha256);
      assert.equal(initialPreviewResponse.payload.compatibility.compatible, true);

      const lockResponse = await acquireIntegrationLock(getPoolFn(), {
        lockType: 'restore',
        reason: 'Block restore apply during integration preview',
      });
      const lockId = lockResponse.id;

      const blockedPreviewResponse = await getBackupRestorePreview(client, backupArtifactId);
      assert.equal(blockedPreviewResponse.response.status, 200);
      assert.equal(blockedPreviewResponse.payload.canApplyRestore, false);
      assert.equal(blockedPreviewResponse.payload.restoreReadiness.blockedByLock, true);
      assert.equal(blockedPreviewResponse.payload.restoreReadiness.blockingLocks.length, 1);
      assert.equal(blockedPreviewResponse.payload.restoreReadiness.blockingLocks[0].id, lockId);

      const blockedApplyResponse = await startBackupRestoreApply(client, backupArtifactId, {
        expectedPayloadSha256,
        idempotencyKey: 'integration-backup-restore-apply-blocked',
      });
      assert.equal(blockedApplyResponse.response.status, 409);
      assert.equal(blockedApplyResponse.payload.error.code, 'recovery_lock_conflict');

      await releaseIntegrationLock(getPoolFn(), lockId);

      const restoreApplyResponse = await startBackupRestoreApply(client, backupArtifactId, {
        expectedPayloadSha256,
        idempotencyKey: 'integration-backup-restore-apply-success',
      });
      assert.equal(restoreApplyResponse.response.status, 202);
      assert.equal(restoreApplyResponse.payload.ok, true);
      assert.equal(restoreApplyResponse.payload.accepted, true);
      assert.equal(restoreApplyResponse.payload.backupArtifact.id, backupArtifactId);
      assert.equal(restoreApplyResponse.payload.restoreResult.settingsUpdated, true);
      assert.equal(restoreApplyResponse.payload.run.operationType, operationRunRegistry.backupRestoreApply.operationType);
      assert.equal(restoreApplyResponse.payload.run.status, 'completed');
      assert.equal(restoreApplyResponse.payload.run.summary.settingsUpdated, true);
      assert.equal(restoreApplyResponse.payload.run.summary.currentStep, 'Restore apply completed');
      assert.equal(
        restoreApplyResponse.payload.restoreResult.appliedScopes.includes('settings'),
        true,
      );

      const restoredSettingsResponse = await client.requestJson('/api/v1/settings');
      assert.equal(restoredSettingsResponse.response.status, 200);
      assert.equal(restoredSettingsResponse.payload.settings.library.discoveryBatchSize, 8);
      assert.equal(restoredSettingsResponse.payload.settings.providers.requestTimeoutMs, 21000);

      const persistedRows = await getPoolFn().query(
        `
          SELECT operation_type, status
          FROM operation_runs
          WHERE operation_type = $1
        `,
        [operationRunRegistry.backupRestoreApply.operationType],
      );
      assert.equal(persistedRows.rows.length, 1);
      assert.equal(persistedRows.rows[0].status, 'completed');

      const activeRestoreLocks = await getPoolFn().query(
        `
          SELECT COUNT(*)::integer AS active_count
          FROM maintenance_locks
          WHERE status = 'active'
        `,
      );
      assert.equal(activeRestoreLocks.rows[0].active_count, 0);

      const auditEvents = await getPoolFn().query(
        `
          SELECT event_type
          FROM audit_events
          WHERE event_type IN ('backup_export_created', 'backup_restore_completed')
          ORDER BY created_at ASC
        `,
      );
      assert.deepEqual(
        auditEvents.rows.map((row) => row.event_type),
        ['backup_export_created', 'backup_restore_completed'],
      );
    }, {
      scenarioName: 'recovery_backup_restore_apply',
    });
  });
});
