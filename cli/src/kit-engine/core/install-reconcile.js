/**
 * install-reconcile.js — the pure three-way reconcile classifier.
 *
 * For each path up to three hashes exist: S (source payload), L (prior lock
 * record), I (installed on disk). The full cell matrix — including the recovery
 * cells skills.sh's overwrite-on-update never handles — is:
 *
 *  S    L    I                         → action
 *  set  -    -                         → create
 *  set  -    =S                        → unchanged   (pre-copied, matches)
 *  set  -    ≠S                        → conflict    (hand-copied, diverged, no lock)
 *  set  set  =S                        → unchanged   (in sync / source moved to match)
 *  set  ≠S   =L                        → update      (upstream changed, user untouched)
 *  set  set  ≠S,≠L                     → conflict    (user edited a managed file)
 *  set  set  -                         → recreate    (managed file deleted / crash-lost)
 *  -    set  =L                        → prune       (left payload; delete only if I==L)
 *  -    set  ≠L                        → conflict    (departed AND user-edited → orphaned)
 *  -    set  -                         → drop        (crash: pruned before lock write)
 *  -    -    present                   → ignore      (never ours)
 *
 * Destructive-integrity gate: a prune is emitted ONLY when I==L, so a plan
 * never lists a drifted/foreign file for deletion (the lock is untrusted). The
 * caller re-verifies the on-disk hash again before unlinking.
 *
 * classify() is pure: no fs reads or writes.
 */

function classify(S, L, I) {
  const hasS = S !== undefined && S !== null;
  const hasL = L !== undefined && L !== null;
  const hasI = I !== undefined && I !== null;

  if (hasS) {
    if (!hasI) return hasL ? "recreate" : "create";
    if (I === S) return "unchanged";
    // I !== S below.
    if (!hasL) return "conflict"; // hand-copied, diverged, no lock
    if (I === L) return "update"; // upstream changed, disk still old
    return "conflict"; // user edited a managed file
  }
  // S absent.
  if (!hasL) return "ignore"; // never ours (or nothing to do)
  if (!hasI) return "drop"; // recorded, gone from disk and source
  if (I === L) return "prune"; // left payload, integrity gate holds
  return "conflict"; // departed AND user-edited → orphaned
}

module.exports = { classify };
