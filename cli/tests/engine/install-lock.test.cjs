/**
 * Tests for install-lock.js — raw-byte hashing and lock-key safety shared by the host lifecycles.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const lock = require('../../src/kit-engine/core/install-lock');

test('hashBytes is sha256 of raw bytes, prefixed', () => {
  const buf = Buffer.from([0, 1, 2, 255]);
  const expected = 'sha256:' + crypto.createHash('sha256').update(buf).digest('hex');
  assert.equal(lock.hashBytes(buf), expected);
});

test('isSafeKey accepts root-relative POSIX paths only', () => {
  for (const key of ['rules/z-a.md', 'skills/z-a/SKILL.md', 'AGENTS.md'])
    assert.equal(lock.isSafeKey(key), true, key);
  for (const key of ['', '.', '..', 'a/../b', '/abs', 'a\\b', 'a//b', 'a\0b', undefined, 7])
    assert.equal(lock.isSafeKey(key), false, String(key));
});
