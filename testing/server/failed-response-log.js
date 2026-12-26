/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */
import { Server } from 'node:http';

const keptAnswers = 5;

/** Only the public error code and message; never the rest of a body, or a query, which may hold private values. */
function describeError(chunk) {
  try {
    const { code, message } = JSON.parse(String(chunk)).error;
    const text = [code, message].filter((value) => typeof value === 'string').join(': ');
    return text ? ` ${text.replaceAll(/\s+/gu, ' ').slice(0, 200)}` : '';
  } catch { return ''; }
}

/** Most tests compare only a status. Remember the last error answers, so a failed scenario can show what they said. */
export function observeErrorAnswers(server) {
  const answers = [];
  if (!(server instanceof Server)) return { answers, restore() {} };
  function observe(request, response) {
    const { end } = response;
    response.end = function observedEnd(chunk, ...rest) {
      if (response.statusCode >= 400) {
        answers.push(`[error-answer] ${request.method} ${request.url.split('?')[0]} ${response.statusCode}${describeError(chunk)}`);
        if (answers.length > keptAnswers) answers.shift();
      }
      return end.call(this, chunk, ...rest);
    };
  }
  server.prependListener('request', observe);
  return { answers, restore: () => server.removeListener('request', observe) };
}
