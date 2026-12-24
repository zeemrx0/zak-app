/** Read-only view of what other kit sources and old installers own in the same control folder. */
const fs = require("node:fs");
const path = require("node:path");
const { LEGACY_LOCK_NAMES, SOURCE_LOCK } = require("../../shared/target-contract");
const { destination, readBytes } = require("./host-install-safety");

const lockDirectory = (root, target) => path.dirname(destination(root, target, target.lock, true));

/** Old single-installer locks cannot be adopted; the user must uninstall them first. */
function assertNoLegacyLock(root, target) {
  const dir = lockDirectory(root, target);
  for (const name of LEGACY_LOCK_NAMES) {
    const file = path.join(dir, name);
    if (readBytes(file) !== null)
      throw new Error(`tier-based zAgentKit install found at ${file}; uninstall it with zak 0.5.x (z-agent-kit 0.9.x), then install again`);
  }
}

/**
 * Paths owned by the locks of every other source in the lock folder, the hook registrations they record and the old
 * AGENTS.md span records they still hold.
 * @returns {{ owners: Map<string, string>, hooks: { source: string }[],
 *   legacy: { source: string, owner?: string, hash?: string }[], issues: string[] }}
 */
function siblingOwners(root, target) {
  const dir = lockDirectory(root, target);
  const owners = new Map(), hooks = [], legacy = [], issues = [];
  let names;
  try { names = fs.readdirSync(dir); }
  catch (error) { if (error.code === "ENOENT") return { owners, hooks, legacy, issues }; throw error; }
  for (const name of names.sort()) {
    const match = SOURCE_LOCK.exec(name);
    if (!match || match[1] === target.source) continue;
    try {
      const lock = JSON.parse(readBytes(path.join(dir, name)).toString("utf8"));
      if (!lock || typeof lock.files !== "object" || lock.files === null || Array.isArray(lock.files)) throw new Error("invalid");
      // Keyed without letter case, because macOS gives both spellings one file.
      for (const rel of Object.keys(lock.files)) if (!owners.has(rel.toLowerCase())) owners.set(rel.toLowerCase(), match[1]);
      if (lock.startup !== undefined || lock.shared !== undefined) legacy.push({ source: match[1], owner: lock.shared?.owner, hash: lock.shared?.hash });
      if (lock.hooks !== undefined) {
        if (!lock.hooks || typeof lock.hooks !== "object" || Array.isArray(lock.hooks)) throw new Error("invalid");
        hooks.push({ source: match[1] });
      }
    } catch {
      issues.push(`unreadable lock ${name}; resolve it manually`);
    }
  }
  return { owners, hooks, legacy, issues };
}
/** The shared hook files and registration stay while another source lists them, or while a peer lock is unreadable. */
const sharedHookHeld = (siblings) => siblings.hooks.length > 0 || siblings.issues.length > 0;
module.exports = { assertNoLegacyLock, siblingOwners, sharedHookHeld };
