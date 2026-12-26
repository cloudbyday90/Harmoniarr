/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { createJsonTestApp, withServer } from '../../testing/server/http-test-helpers.js';

const app = () => createJsonTestApp((routes) => {
  routes.get('/fine', (_request, response) => response.json({ secret: 'fine-body' }));
  routes.post('/refused', (_request, response) => response.status(409).json({ ok: false, token: 'private-token',
    error: { code: 'already_there', message: `Already there\n${'x'.repeat(500)}` } }));
  routes.get('/numbered/:id', (request, response) => response.status(500 + Number(request.params.id)).json({ error: { code: `code_${request.params.id}` } }));
  routes.get('/plain', (_request, response) => response.status(503).send('private plain text'));
});

test('a failed scenario names the error answers it had received, without their other contents', async () => {
  const lines = []; const primary = new Error('409 !== 200');
  await assert.rejects(withServer(app(), async (baseUrl) => {
    await (await fetch(`${baseUrl}/fine`)).text();
    await (await fetch(`${baseUrl}/refused?code=private-query`, { method: 'POST' })).text();
    await (await fetch(`${baseUrl}/plain`)).text();
    throw primary;
  }, { log: (line) => lines.push(line) }), (error) => error === primary);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^\[error-answer\] POST \/refused 409 already_there: Already there x+$/u);
  assert.ok(lines[0].length < 300);
  assert.equal(lines[1], '[error-answer] GET /plain 503');
  assert.equal(lines.join().includes('private'), false);
});

test('only the last five error answers are kept', async () => {
  const lines = [];
  await assert.rejects(withServer(app(), async (baseUrl) => {
    for (const id of [1, 2, 3, 4, 5, 6, 7]) await (await fetch(`${baseUrl}/numbered/${id}`)).text();
    throw null;
  }, { log: (line) => lines.push(line) }), (error) => error === null);
  assert.deepEqual(lines.map((line) => line.split(' ').at(-1)), ['code_3', 'code_4', 'code_5', 'code_6', 'code_7']);
});

test('a scenario that passes says nothing, and the server keeps its own listeners', async () => {
  const lines = []; const server = createServer((_request, response) => { response.statusCode = 500; response.end(Buffer.from('raw')); });
  const before = server.listeners('request');
  assert.equal(await withServer(server, async (baseUrl) => (await fetch(baseUrl)).text(), { log: (line) => lines.push(line) }), 'raw');
  assert.deepEqual(lines, []); assert.deepEqual(server.listeners('request'), before);
});
