/** Guard for installer roots. */

const fs = require('fs');

/**
 * Refuse to install into a symlinked root.
 *
 * Path checks are lexical, so a root that is itself a symlink passes them while
 * writes and deletes go straight through it to wherever it points. Absent → fine: it gets created as a real dir.
 */
function assertRootNotSymlink(root) {
  let stat;
  try { stat = fs.lstatSync(root); } catch (_) { return; }
  if (stat.isSymbolicLink()) {
    throw new Error(`refusing: install root is a symlink and may redirect writes outside it — ${root}`);
  }
}

module.exports = { assertRootNotSymlink };
