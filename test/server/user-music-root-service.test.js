import assert from 'node:assert/strict';
import test from 'node:test';
import {
  normalizeUserMusicRoots,
} from '../../src/server/paths/user-music-root-service.js';

test('normalizeUserMusicRoots normalizes path separators and trims values', () => {
  assert.deepEqual(normalizeUserMusicRoots([{
    relativeRoot: ' household\\alice ',
    userId: ' user-1 ',
  }]), [{
    relativeRoot: 'household/alice',
    userId: 'user-1',
  }]);
});

test('normalizeUserMusicRoots rejects duplicate user ids and traversal roots', () => {
  assert.throws(
    () => normalizeUserMusicRoots([{
      relativeRoot: 'alice',
      userId: 'user-1',
    }, {
      relativeRoot: 'other',
      userId: 'user-1',
    }]),
    /duplicate userId values/,
  );

  assert.throws(
    () => normalizeUserMusicRoots([{
      relativeRoot: '../escape',
      userId: 'user-1',
    }]),
    /must not contain dot traversal segments/,
  );
});
