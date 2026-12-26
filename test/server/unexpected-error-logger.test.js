/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * Licensed under GPL-3.0-or-later. See LICENSE.
 */
import assert from 'node:assert/strict';
import { fsync, openSync, closeSync } from 'node:fs';
import test from 'node:test';
import { createUnexpectedErrorLogger } from '../../src/server/unexpected-error-logger.js';

const request = { method: 'POST', originalUrl: '/api/v1/library/media-requests/42?token=PRIVATE' };

function logged(error, { status = 500, ...overrides } = {}) {
  const writes = [];
  createUnexpectedErrorLogger({ stderr: { write: (line) => writes.push(line) } })({ error, status, request: { ...request, ...overrides } });
  assert.equal(writes.length, 1); assert.ok(writes[0].endsWith('\n'));
  assert.equal(writes[0].trimEnd().includes('\n'), false);
  return writes[0].trimEnd();
}
const withoutStack = (error) => Object.defineProperty(error, 'stack', { value: undefined });

test('an unexpected error names the request, the kind of error, its codes and its message', () => {
  const error = withoutStack(Object.assign(new Error('EPERM: operation not permitted, fsync'), { code: 'EPERM', syscall: 'fsync', errno: -4048 }));
  assert.equal(logged(error), '[harmoniarr-error] POST /api/v1/library/media-requests/42 500 Error code=EPERM syscall=fsync'
    + ' message="EPERM: operation not permitted, fsync"');
  assert.match(logged(error, { status: 503 }), / 503 Error code=EPERM/u);
});

test('a real system error says where in the server it came from', async () => {
  const handle = openSync(import.meta.filename, 'r'); closeSync(handle);
  const error = await new Promise((resolve) => { fsync(handle, resolve); });
  const line = logged(Object.assign(error, { stack: [
    'Error: EBADF: bad file descriptor, fsync', '    at async fsync (node:internal/fs/promises:1553:10)',
    '    at async file:///C:/My%20Music/app/dist/server/recovery/sync-service.js:29:7',
    '    at async Object.publish (file:///app/server-dist/recovery/file-service.js:283:7)',
    '    at async file:///app/server-dist/index.js:12:3',
    '    at Parser.parse (/app/node_modules/pg-protocol/dist/parser.js:285:98)',
    '    at new Client (/app/src/server/library/store.js:9:1)', ...Array.from({ length: 9 }, (_, n) => `    at extra (/app/src/server/extra-${n}.js:1:1)`),
  ].join('\n') }));
  assert.match(line, / Error code=EBADF syscall=fsync message="EBADF: bad file descriptor, fsync"/u);
  assert.ok(line.endsWith(' at=sync-service.js:29,file-service.js:283,index.js:12,store.js:9,extra-0.js:1'), line);
});

test('a database error names the rule it broke, never the values', () => {
  const error = withoutStack(Object.assign(new Error('duplicate key value violates unique constraint "app_users_username_key"'), { name: 'error', code: '23505',
    table: 'app_users', column: 'username', constraint: 'app_users_username_key', detail: 'Key (username)=(PRIVATE) already exists.', where: 'PRIVATE',
    query: 'PRIVATE', parameters: ['PRIVATE'] }));
  assert.equal(logged(error), '[harmoniarr-error] POST /api/v1/library/media-requests/42 500 error code=23505 constraint=app_users_username_key'
    + ' table=app_users column=username message="duplicate key value violates unique constraint [...]"');
});

test('text in quotation marks is left out, because errors quote what somebody sent', () => {
  const badJson = (text) => { try { JSON.parse(text); } catch (error) { return withoutStack(error); } return assert.fail('must not parse'); };
  const badHeader = () => { try { new Headers({ 'X-API-Key': 'PRIVATE\nkey' }); } catch (error) { return withoutStack(error); } return assert.fail('must refuse'); };
  const cases = [badJson('PRIVATE'), badJson('{"password":"PRIVATE"x'), badJson("{'a':'PRIVATE'}"), badHeader(),
    ...["invalid input syntax for type uuid: \"PRIVATE\"", "ENOENT: no such file, open '/music/PRIVATE/it's here.flac'", 'Bad `PRIVATE` value',
      "ENOENT: no such file, open '/music/the dogs' PRIVATE.flac'", "\"closed\" then 'PRIVATE",
      'Failed to parse URL from https://PRIVATE:PRIVATE@example.test/PRIVATE', 'Never closed "PRIVATE', "Never closed 'PRIVATE"].map((message) => withoutStack(new Error(message)))];
  for (const error of cases) assert.equal(logged(error).includes('PRIVATE'), false, error.message);
  assert.match(logged(withoutStack(new Error("The server can't answer, so it didn't"))), /message="The server can't answer, so it didn't"$/u);
  assert.match(logged(withoutStack(new TypeError("Cannot read properties of undefined (reading 'id')"))), /TypeError message="Cannot read properties of undefined \(reading \[\.\.\.\]\)"$/u);
});

test('known secrets, addresses and folders are removed, and long or multi-line text stays one short line', () => {
  const error = withoutStack(new Error(`Failed token=PRIVATE Bearer PRIVATE.PRIVATE for ops@PRIVATE.example at /app/data/PRIVATE/key\r\n[harmoniarr] forged\u001b[31m ${'x'.repeat(2_000)}`));
  const line = logged(error);
  assert.equal(line.includes('PRIVATE'), false); assert.equal(line.includes('\u001b'), false); assert.ok(line.length < 500);
  const long = logged(new Error('short'), { originalUrl: `/${'a'.repeat(5_000)}`, method: 'GET' });
  assert.ok(long.length < 900);
});

test('the error behind an error is named too, up to a limit', () => {
  const root = withoutStack(Object.assign(new Error('connect refused'), { code: 'ECONNREFUSED' }));
  assert.ok(logged(withoutStack(new Error('Could not start', { cause: root }))).endsWith('Error message="Could not start" caused by Error code=ECONNREFUSED message="connect refused"'));
  const loop = withoutStack(new Error('loop')); loop.cause = loop;
  assert.equal(logged(loop).split('caused by').length, 3);
});

test('values that are not errors, and errors that fight back, still give one safe line', () => {
  for (const [value, kind] of [[null, 'null'], [undefined, 'undefined'], ['PRIVATE', 'string'], [Symbol('PRIVATE'), 'symbol'], [{ message: 'PRIVATE' }, 'object']]) {
    assert.equal(logged(value), `[harmoniarr-error] POST /api/v1/library/media-requests/42 500 thrown ${kind}`);
  }
  const hostile = new Proxy(new Error('PRIVATE'), { get() { throw new Error('PRIVATE getter'); } });
  assert.equal(logged(hostile), '[harmoniarr-error] POST /api/v1/library/media-requests/42 500 Error');
  const odd = withoutStack(Object.assign(new Error(''), { name: 'PRIVATE name with spaces', code: 'PRIVATE code\n', table: { PRIVATE: 1 }, syscall: 'x'.repeat(500) }));
  assert.equal(logged(odd), '[harmoniarr-error] POST /api/v1/library/media-requests/42 500 Error');
});
