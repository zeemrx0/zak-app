/**
 * install-lock.js — lock primitives shared by the host lifecycles.
 *
 * Locks map every installer-owned path to a raw-byte SHA-256. Keys are
 * validated non-empty POSIX root-relative paths because the on-disk lock is
 * user/VCS-writable and therefore untrusted destructive input.
 */

const path = require('path');
const crypto = require('crypto');

function hashBytes(buf) {
  return 'sha256:' + crypto.createHash('sha256').update(buf).digest('hex');
}

// A lock key must be a real POSIX-relative path below the root: no absolute
// paths, no `.`/`..` segments, no NUL, no backslashes.
function isSafeKey(rel) {
  if (typeof rel !== 'string' || rel === '' || rel.includes('\0')) return false;
  if (rel.includes('\\') || path.isAbsolute(rel)) return false;
  const parts = rel.split('/');
  return parts.every((p) => p !== '' && p !== '.' && p !== '..');
}

module.exports = { hashBytes, isSafeKey };
