/**
 * Tests for install-reconcile.js — the full 12-cell classify matrix.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { classify } = require('../../src/kit-engine/core/install-reconcile');

const S = 'sha256:S';
const L = 'sha256:L';
const X = 'sha256:X'; // a third, user-edited value

test('classify covers every cell of the matrix', () => {
  // S set
  assert.equal(classify(S, undefined, undefined), 'create');
  assert.equal(classify(S, undefined, S), 'unchanged');       // pre-copied matches
  assert.equal(classify(S, undefined, X), 'conflict');        // hand-copied diverged, no lock
  assert.equal(classify(S, S, S), 'unchanged');               // in sync
  assert.equal(classify(S, L, L), 'update');                  // upstream changed, untouched
  assert.equal(classify(S, L, X), 'conflict');                // user edited a managed file
  assert.equal(classify(S, L, S), 'unchanged');               // source moved, disk already matches
  assert.equal(classify(S, L, undefined), 'recreate');        // managed file deleted
  // S absent
  assert.equal(classify(undefined, L, L), 'prune');           // left payload, I==L
  assert.equal(classify(undefined, L, X), 'conflict');        // departed AND edited → orphan
  assert.equal(classify(undefined, L, undefined), 'drop');    // crash: pruned before lock
  assert.equal(classify(undefined, undefined, X), 'ignore');  // never ours
});
