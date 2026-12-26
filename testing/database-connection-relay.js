/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */
import { once } from 'node:events';
import { connect, createServer } from 'node:net';

// PostgreSQL answers this question (SSLRequest) with one byte before anything else is said on a connection.
const question = Buffer.from([0, 0, 0, 8, 4, 210, 22, 47]);
const plainConnection = 'N'.charCodeAt(0);

/**
 * Docker Desktop sometimes accepts a new connection and then never passes it on, however long one waits. The relay
 * proves that the database answers on a connection before a client uses it, and replaces one that stays silent. Only
 * the opening is covered: once joined, a client sees every later error itself. `counts` keeps each replacement visible.
 */
export async function openDatabaseConnectionRelay({ host, port, answerWithinMs = 500, giveUpAfterMs = 10_000 }) {
  const sockets = new Set(); const counts = { opened: 0, unanswered: 0, failed: 0 }; let closing;
  const track = (socket) => {
    sockets.add(socket); socket.setNoDelay(true);
    socket.on('error', () => socket.destroy()); socket.once('close', () => sockets.delete(socket));
    return socket;
  };

  function join(client, database) {
    client.pipe(database); database.pipe(client);
    client.once('close', () => database.destroy());
    // An orderly end still delivers what the database said last.
    database.once('close', () => { if (!database.readableEnded) client.destroy(); });
  }

  function serve(client) {
    track(client); const attempts = new Map(); const early = []; const started = Date.now();
    let timer; let settled = false; let left = false;
    // Reading while it waits is the only way to notice that a client has left.
    const keep = (chunk) => { early.push(chunk); };

    function settle(winner) {
      if (settled) return;
      settled = true; clearInterval(timer); client.off('data', keep); client.off('end', leave); client.pause();
      for (const [socket, openedAt] of attempts) {
        if (socket === winner) continue;
        if (Date.now() - openedAt >= answerWithinMs) counts.unanswered += 1;
        socket.destroy();
      }
      if (winner) { counts.opened += 1; if (early.length) client.unshift(Buffer.concat(early)); join(client, winner); return; }
      if (!left) counts.failed += 1;
      client.destroy();
    }
    function leave() { left = true; settle(null); }

    function attempt() {
      const socket = track(connect({ host, port, allowHalfOpen: true })); attempts.set(socket, Date.now());
      const lost = () => { attempts.delete(socket); if (!attempts.size) settle(null); };
      socket.once('close', lost); socket.once('connect', () => socket.write(question));
      socket.once('data', (chunk) => {
        if (settled) return;
        if (chunk.length !== 1 || chunk[0] !== plainConnection) { socket.destroy(); return; }
        socket.off('close', lost); socket.pause(); settle(socket);
      });
    }

    client.on('data', keep); client.once('end', leave); client.once('close', leave);
    timer = setInterval(() => { if (Date.now() - started >= giveUpAfterMs) settle(null); else attempt(); }, answerWithinMs);
    attempt();
  }

  const server = createServer({ allowHalfOpen: true }, serve);
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  return {
    host: '127.0.0.1', port: server.address().port, counts: () => ({ ...counts }),
    close() {
      closing ??= new Promise((resolve) => { server.close(() => resolve()); for (const socket of sockets) socket.destroy(); });
      return closing;
    },
  };
}
