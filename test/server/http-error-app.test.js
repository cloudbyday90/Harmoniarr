/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * Licensed under GPL-3.0-or-later. See LICENSE.
 */
import assert from 'node:assert/strict';
import { connect } from 'node:net';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createApp } from '../../src/server/app.js';
import { createApiError } from '../../src/server/api-error.js';
import { createPushModule } from '../../src/server/push/push-module.js';
import { normalizeMetadataArtistReadView } from '../../src/server/metadata/metadata-artist-read-view.js';
import { normalizeOperatorArtistMonitoringPatch } from '../../src/server/metadata/operator-artist-monitoring-service.js';
import { decodeTimelineCursor } from '../../src/server/timeline-pagination.js';
import { normalizeStageSummaryLimit } from '../../src/server/import-candidates/import-candidate-stage-summary.js';
import { withServer } from '../../testing/server/http-test-helpers.js';

test('actual app middleware bounds unexpected failures and preserves public validation, conflict and dependency errors', async () => {
  let fail = () => { throw new Error('PRIVATE-key /data/key.pem SELECT secret'); };
  const { app, providerHttpService, plexHttpClient } = createApp({
    createDeploymentSecurityService: () => ({ getPolicy: async () => ({}) }),
    createPushModule: () => createPushModule({ pushNotificationService: {} }),
    registerAuthRoutes: target => {
      target.get('/api/v1/test/error', async () => fail());
      target.post('/api/v1/test/error', async () => fail());
    },
  });
  try {
    await withServer(app, async baseUrl => {
      const request = async (status, code, message, options) => {
        const response = await fetch(baseUrl + '/api/v1/test/error', options);
        assert.equal(response.status, status); assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.equal(response.headers.get('x-secret'), null);
        const payload = await response.json(); assert.deepEqual(payload, { ok: false, error: { code, message } });
        assert.ok(!JSON.stringify(payload).includes('PRIVATE'));
      };
      for (const error of [new Error('PRIVATE-key /data/key.pem SELECT secret'), Object.assign(new Error('PRIVATE-native'), { status: 404, code: 'validation_error', expose: true, headers: { 'X-Secret': 'PRIVATE' } }), { status: 799, code: 'PRIVATE', message: 'PRIVATE' }]) {
        fail = () => { throw error; }; await request(500, 'internal_error', 'Unexpected server error');
      }
      for (const [validate, message] of [[() => normalizeMetadataArtistReadView('other'), 'view must be full or summary'], [() => normalizeOperatorArtistMonitoringPatch({}), 'isMonitored must be a boolean'], [() => decodeTimelineCursor('not-json'), 'before must be a valid cursor'], [() => normalizeStageSummaryLimit(0), 'limit must be an integer between 1 and 1000']]) {
        fail = validate; await request(400, 'validation_error', message);
      }
      fail = () => { throw createApiError(409, 'conflict', 'Resource already exists'); }; await request(409, 'conflict', 'Resource already exists');
      fail = () => { throw Object.assign(new Error('PRIVATE connection'), { code: 'ECONNREFUSED' }); }; await request(503, 'database_unavailable', 'Database is temporarily unavailable');
      fail = () => { throw createApiError(503, 'auth_lookup_unavailable', 'Authentication lookup is temporarily unavailable'); }; await request(503, 'auth_lookup_unavailable', 'Authentication lookup is temporarily unavailable');
      for (const address of ['/api/v1/metadata/artists/%zz', '/api/v1/users/%/detail']) {
        const response = await fetch(baseUrl + address);
        assert.equal(response.status, 400); assert.deepEqual(await response.json(), { ok: false, error: { code: 'invalid_address', message: 'This address is not valid' } });
      }
      await request(400, 'invalid_json', 'Request body must contain valid JSON', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"PRIVATE":' });
      await request(413, 'payload_too_large', 'Request body exceeds the supported size limit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ value: 'PRIVATE'.repeat(160_000) }) });
    });
  } finally { await providerHttpService.close(); await plexHttpClient.close(); }
});

test('the server log names the cause of an unexpected failure once, without what the person sent', async t => {
  let fail;
  const lines = [];
  t.mock.method(process.stderr, 'write', chunk => { lines.push(String(chunk)); return true; });
  const { app, providerHttpService, plexHttpClient } = createApp({
    createDeploymentSecurityService: () => ({ getPolicy: async () => ({}) }),
    createPushModule: () => createPushModule({ pushNotificationService: {} }),
    registerAuthRoutes: target => { target.post('/api/v1/test/library/:id', async () => fail()); },
  });
  try {
    await withServer(app, async baseUrl => {
      const send = async (status, body = '{"password":"PRIVATE"}') => {
        lines.length = 0;
        const response = await fetch(`${baseUrl}/api/v1/test/library/7?token=PRIVATE`, { method: 'POST', body,
          headers: { 'content-type': 'application/json', authorization: 'Bearer PRIVATE', cookie: 'session=PRIVATE' } });
        assert.equal(response.status, status); assert.equal((await response.text()).includes('fsync'), false);
        assert.equal(lines.join('').includes('PRIVATE'), false); return lines.join('');
      };
      fail = () => { throw Object.assign(new Error('EPERM: operation not permitted, fsync'), { code: 'EPERM', syscall: 'fsync' }); };
      assert.equal(await send(500), '[harmoniarr-error] POST /api/v1/test/library/7 500 Error code=EPERM syscall=fsync message="EPERM: operation not permitted, fsync"\n');
      fail = () => { throw Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED', syscall: 'connect' }); };
      assert.equal(await send(503), '[harmoniarr-error] POST /api/v1/test/library/7 503 Error code=ECONNREFUSED syscall=connect message="connect ECONNREFUSED 127.0.0.1:5432"\n');
      fail = () => { throw createApiError(409, 'conflict', 'Resource already exists'); }; assert.equal(await send(409), '');
      assert.equal(await send(400, '{"PRIVATE":'), '');
      lines.length = 0;
      const socket = connect(Number(new URL(baseUrl).port), '127.0.0.1', () => {
        socket.write('POST /api/v1/test/library/7 HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"half":');
      });
      await delay(100); socket.destroy(); await delay(100);
      assert.equal(lines.join(''), '');
    });
  } finally { await providerHttpService.close(); await plexHttpClient.close(); }
});
