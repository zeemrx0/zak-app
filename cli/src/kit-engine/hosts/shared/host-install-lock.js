/** Strict bounded-host manifests for the source-scoped lock. */
const { ownsFile, isGeneratedHookPath } = require("./host-targets");
const { hookRels } = require("./codex-hook-assets");
const { destination, readBytes } = require("./host-install-safety");
const { assertNoLegacyLock } = require("./sibling-locks");
const { KIT_ID } = require("../../../shared/kit-layout");
const HASH = /^sha256:[a-f0-9]{64}$/;
const LOCK_VERSION = 3;
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const validKit = (kit) => typeof kit === "string" && KIT_ID.test(kit);

const { normalizeResources } = require("../../shared/resource-selection");
function validateEntry(entry) {
  if (!object(entry) || typeof entry.hash !== "string" || !HASH.test(entry.hash) ||
      typeof entry.installedAt !== "string" || typeof entry.updatedAt !== "string" ||
      (entry.kit !== undefined && !validKit(entry.kit)))
    throw new Error("invalid host lock entry");
}
function readHostLock(root, target) {
  assertNoLegacyLock(root, target);
  const raw = readBytes(destination(root, target, target.lock, true));
  if (!raw) return { raw, prior: null };
  let prior;
  try {
    prior = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new Error("corrupt host lock; restore or resolve manually");
  }
  if (!object(prior) || prior.lockVersion !== LOCK_VERSION || prior.source !== target.source ||
      prior.target !== target.name || prior.scope !== (target.scope === "user" ? "user" : "repository") ||
      !object(prior.files) || !Array.isArray(prior.kits) ||
      !prior.kits.every(validKit) || typeof prior.kitVersion !== "string")
    throw new Error("invalid, wrong-target, or unsupported host lock");
  if (prior.selectedResources !== undefined) prior.selectedResources = normalizeResources(prior.selectedResources);
  if (prior.follows !== undefined && (!["claude", "codex"].includes(prior.follows) || prior.follows === target.name))
    throw new Error("invalid host lock follows");
  for (const [rel, entry] of Object.entries(prior.files)) {
    if (!ownsFile(target, rel)) throw new Error("unsafe host lock path: " + rel);
    if (isGeneratedHookPath(target, rel)) throw new Error(`invalid host lock: ${rel} is a generated hook file and cannot be an ordinary entry`);
    validateEntry(entry);
  }
  // Earlier installers recorded startup spans in AGENTS.md; the records stay readable so an update can migrate them.
  for (const key of ["startup", "shared"]) if (prior[key] !== undefined) {
    if (target.name === "claude" || !object(prior[key]) || prior[key].path !== "AGENTS.md") throw new Error(`invalid host ${key} record`);
    validateEntry(prior[key]);
  }
  if (prior.hooks !== undefined) {
    if (target.name === "claude" || !object(prior.hooks) || prior.hooks.path !== hookRels(target).hooksJson ||
        (prior.hooks.context !== undefined && typeof prior.hooks.context !== "boolean"))
      throw new Error("invalid host hooks record");
  }
  return { raw, prior };
}
function record(hash, old, kit, now) {
  return {
    hash,
    ...(kit ? { kit } : {}),
    installedAt: old ? old.installedAt : now,
    updatedAt: old && old.hash === hash ? old.updatedAt : now,
  };
}
function buildHostLock(target, kitVersion, kits, files, hooks, prior, selectedResources, follows) {
  return {
    lockVersion: LOCK_VERSION,
    source: target.source,
    target: target.name,
    scope: target.scope === "user" ? "user" : "repository",
    kitVersion: prior ? prior.kitVersion : kitVersion,
    kits: [...kits].sort(),
    ...(selectedResources === undefined ? {} : { selectedResources: normalizeResources(selectedResources) }),
    ...(follows === undefined ? {} : { follows }),
    files: Object.fromEntries(Object.keys(files).sort().map(key => [key, files[key]])),
    ...(hooks ? { hooks } : {}),
  };
}
const serialize = (value) => Buffer.from(JSON.stringify(value, null, 2) + "\n");
module.exports = { readHostLock, record, buildHostLock, serialize };
