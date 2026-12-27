/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { connect, createServer } from 'node:net';
import test from 'node:test';
import { openDatabaseConnectionRelay } from '../../testing/database-connection-relay.js';

const question = Buffer.from([0, 0, 0, 8, 4, 210, 22, 47]);
const answer = Buffer.from('N');

/** Stands in for Docker and the database: `answers` says which connections, in order, get an answer. */
async function startDatabase(t, answers = () => true, onAnswered = (socket) => socket.pipe(socket)) {
  const sockets = [];
  const server = createServer((socket) => {
    const index = sockets.push(socket) - 1;
    socket.on('error', () => {});
    socket.once('data', (chunk) => {
      assert.deepEqual(chunk, question);
      if (!answers(index)) return;
      socket.write(answer); onAnswered(socket);
    });
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { for (const socket of sockets) socket.destroy(); server.close(); });
  return { host: '127.0.0.1', port: server.address().port, sockets, server };
}

// The limits leave room for a machine that is busy with other tests.
async function startRelay(t, database, options = {}) {
  const relay = await openDatabaseConnectionRelay({ host: database.host, port: database.port, answerWithinMs: 100, giveUpAfterMs: 2_000, ...options });
  t.after(() => relay.close());
  return relay;
}

function openClient(t, relay) {
  const client = connect({ host: relay.host, port: relay.port });
  client.on('error', () => {}); t.after(() => client.destroy());
  return client;
}

async function readBytes(socket, length) {
  const chunks = []; let size = 0;
  for await (const chunk of socket.iterator({ destroyOnReturn: false })) {
    chunks.push(chunk); size += chunk.length;
    if (size >= length) break;
  }
  return Buffer.concat(chunks);
}

test('a client gets exactly its own traffic, without the relay question or its answer', { timeout: 5_000 }, async (t) => {
  const relay = await startRelay(t, await startDatabase(t));
  const client = openClient(t, relay); const sent = Buffer.alloc(300_000, 'harmoniarr');
  client.write(sent);
  assert.deepEqual(await readBytes(client, sent.length), sent);
  assert.deepEqual(relay.counts(), { opened: 1, unanswered: 0, failed: 0 });
});

test('a connection that is never answered is replaced before the client uses it, and is counted', { timeout: 5_000 }, async (t) => {
  const database = await startDatabase(t, (index) => index >= 2);
  const relay = await startRelay(t, database); const client = openClient(t, relay);
  client.write('hello');
  assert.equal((await readBytes(client, 5)).toString(), 'hello');
  assert.deepEqual(relay.counts(), { opened: 1, unanswered: 2, failed: 0 });
  assert.equal(database.sockets.length, 3);
});

test('a database that never answers still fails the client, and is counted', { timeout: 5_000 }, async (t) => {
  const relay = await startRelay(t, await startDatabase(t, () => false), { giveUpAfterMs: 1_000 });
  const client = openClient(t, relay); await once(client, 'close');
  const counts = relay.counts();
  assert.equal(counts.opened, 0); assert.equal(counts.failed, 1); assert.ok(counts.unanswered >= 2);
});

test('a database that is not there fails the client at once', { timeout: 5_000 }, async (t) => {
  const database = await startDatabase(t); database.server.close(); await once(database.server, 'close');
  const relay = await startRelay(t, database, { answerWithinMs: 60_000, giveUpAfterMs: 60_000 });
  const client = openClient(t, relay); await once(client, 'close');
  assert.deepEqual(relay.counts(), { opened: 0, unanswered: 0, failed: 1 });
});

test('the last message from the database reaches the client before the connection ends', { timeout: 5_000 }, async (t) => {
  const last = Buffer.alloc(200_000, 'x');
  const relay = await startRelay(t, await startDatabase(t, () => true, (socket) => socket.once('data', () => socket.end(last))));
  const client = openClient(t, relay); client.write('a'); const chunks = [];
  for await (const chunk of client) chunks.push(chunk);
  assert.equal(Buffer.concat(chunks).length, last.length);
});

test('a client that leaves, even while waiting, takes its database connections with it', { timeout: 5_000 }, async (t) => {
  const database = await startDatabase(t, (index) => index === 0);
  const relay = await startRelay(t, database, { answerWithinMs: 60_000, giveUpAfterMs: 60_000 });
  const settled = openClient(t, relay); settled.write('a'); await readBytes(settled, 1);
  const waiting = openClient(t, relay);
  while (database.sockets.length < 2) await new Promise((resolve) => { setTimeout(resolve, 5); });
  const closed = database.sockets.map((socket) => once(socket, 'close'));
  settled.destroy(); waiting.destroy(); await Promise.all(closed);
  assert.deepEqual(relay.counts(), { opened: 1, unanswered: 0, failed: 0 });
});

test('a client that gives up on a silent database still leaves the silence counted', { timeout: 5_000 }, async (t) => {
  const database = await startDatabase(t, () => false); const relay = await startRelay(t, database, { giveUpAfterMs: 60_000 });
  const client = openClient(t, relay);
  while (database.sockets.length < 3) await new Promise((resolve) => { setTimeout(resolve, 5); });
  const closed = once(database.sockets[0], 'close'); client.destroy(); await closed;
  const counts = relay.counts();
  assert.ok(counts.unanswered >= 1); assert.equal(counts.failed, 0); assert.equal(counts.opened, 0);
});

test('closing the relay ends every connection and takes no more', { timeout: 5_000 }, async (t) => {
  const database = await startDatabase(t); const relay = await startRelay(t, database);
  const client = openClient(t, relay); client.write('a'); await readBytes(client, 1);
  const closed = Promise.all([once(client, 'close'), once(database.sockets[0], 'close')]);
  await relay.close(); await relay.close(); await closed;
  const [error] = await once(connect({ host: relay.host, port: relay.port }), 'error');
  assert.equal(error.code, 'ECONNREFUSED');
});
