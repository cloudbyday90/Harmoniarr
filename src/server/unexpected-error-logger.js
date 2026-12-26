/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * Licensed under GPL-3.0-or-later. See LICENSE.
 */
import { createControlPlaneRedactionService } from './control-plane-redaction-service.js';

const prefix = '[harmoniarr-error]';
const leftOut = '[...]';
const maxErrors = 3;
const maxFrames = 5;
const namedFields = ['code', 'syscall', 'constraint', 'table', 'column'];
// The server is in src/server here, dist/server once built, and /app/server-dist in the container.
const serverFrame = /^\s+at .*[\\/](?:(?:src|dist)[\\/]server|server-dist)[\\/](?:.*[\\/])?([\w.-]+\.js):(\d+)/u;

// An error can be anything that was thrown, including objects whose fields throw when read.
function read(error, field) {
  try { return error[field]; } catch { return undefined; }
}
function isError(value) {
  try { return value instanceof Error; } catch { return false; }
}
const text = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : '';
const identifier = (value) => /^[\w.-]{1,64}$/u.test(value) ? value : '';

/** Errors repeat what somebody sent inside quotation marks, sometimes with more marks inside, so leave out first to last. */
function withoutQuotedText(message) {
  return message.replace(/(?:["`]|(?<!\w)').*(?:["`]|'(?!\w))/su, leftOut).replace(/(?:["`]|(?<!\w)').*$/su, leftOut);
}

function serverFrames(error) {
  return text(read(error, 'stack'), 10_000).split('\n').filter((line) => !line.includes('node_modules'))
    .map((line) => serverFrame.exec(line)).filter(Boolean).slice(0, maxFrames).map(([, file, line]) => `${file}:${line}`);
}

/**
 * One line for the server's own log about a failure nobody planned for. The person only ever sees the general answer.
 * It holds names, codes and places in the code, and never the request's body, query or headers, or the values a database error carries.
 */
export function createUnexpectedErrorLogger({
  controlPlaneRedactionService = createControlPlaneRedactionService(),
  stderr = process.stderr,
} = {}) {
  function cleanMessage(error) {
    const message = withoutQuotedText(text(read(error, 'message'), 2_000)).replaceAll(/\b[a-z][a-z\d+.-]*:\/\/\S+/giu, leftOut);
    return (controlPlaneRedactionService.redactLogMessage(message) ?? '').replaceAll(/[\p{C}\s]+/gu, ' ').trim().slice(0, 300);
  }

  function describe(error) {
    if (!isError(error)) return `thrown ${error === null ? 'null' : typeof error}`;
    const parts = [identifier(text(read(error, 'name'), 100)) || 'Error'];
    for (const field of namedFields) {
      const value = identifier(text(read(error, field), 100));
      if (value) parts.push(`${field}=${value}`);
    }
    const message = cleanMessage(error), frames = serverFrames(error);
    if (message) parts.push(`message="${message}"`);
    if (frames.length) parts.push(`at=${frames.join(',')}`);
    return parts.join(' ');
  }

  return function logUnexpectedError({ error, request, status }) {
    const described = [describe(error)];
    for (let cause = read(error, 'cause'); isError(cause) && described.length < maxErrors; cause = read(cause, 'cause')) described.push(describe(cause));
    const path = text(request.originalUrl, 2_000).split('?')[0].replaceAll(/[^\x21-\x7e]/gu, '?').slice(0, 200);
    stderr.write(`${prefix} ${request.method} ${path} ${status} ${described.join(' caused by ')}\n`);
  };
}
