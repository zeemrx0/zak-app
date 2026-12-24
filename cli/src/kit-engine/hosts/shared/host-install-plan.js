/** Three-way host reconciliation, with explicit adoption of shared resources. */
const { hashBytes } = require("../../core/install-lock");
const { classify } = require("../../core/install-reconcile");
const { destination, readBytes, preflight } = require("./host-install-safety");
const { record, buildHostLock, serialize } = require("./host-install-lock");
const { hookRels } = require("./codex-hook-assets");
const { isGeneratedHookPath } = require("./host-targets");
const { splitAssets, planHookAssets, planHooksJson, planLegacyStrip, hookCapIssue } = require("./host-hooks-plan");
const { siblingOwners, sharedHookHeld } = require("./sibling-locks");

function planHost(params) {
  const {
    root,
    target,
    files = {},
    hooks = false,
    prior,
    raw,
    kits = [],
    kitVersion,
    args = {},
    inheritedPaths = [],
  } = params;
  const uninstall = !!args.uninstall;
  const { assets, rest } = splitAssets(target, uninstall ? {} : files);
  const desired = rest;
  const oldFiles = prior ? prior.files : {};
  const codex = target.name === "codex";
  const hook = hookRels(target), legacy = !!(prior?.startup || prior?.shared);
  // What zak meant to write in a run that never committed its lock. Hook files go by their signature instead.
  const intended = args.receipt?.intended || {};
  const rels = [
    ...new Set([...Object.keys(desired), ...Object.keys(oldFiles), ...inheritedPaths,
      ...Object.keys(intended).filter((rel) => rel !== hook.hooksJson && !isGeneratedHookPath(target, rel))]),
  ].sort();
  const generated = rels.find((rel) => isGeneratedHookPath(target, rel));
  if (generated) throw new Error(`${generated} is a generated hook file; the ordinary reconcile and prune never touch it`);
  preflight(root, target, [...rels, ...(codex ? [hook.script, hook.shared, hook.context, hook.hooksJson, ...(legacy ? ["AGENTS.md"] : [])] : [])]);
  const snapshots = new Map([[target.lock, raw]]);
  const siblings = siblingOwners(root, target);
  const operations = [],
    hookOps = [],
    registerOps = [],
    legacyOps = [],
    conflicts = [],
    unchanged = [],
    adopted = [];
  const nextFiles = {};
  const ownNames = new Set(Object.keys(oldFiles).map((rel) => rel.toLowerCase()));
  // zak's private receipt says which paths it installed. The lock can be replaced, so alone it owns nothing.
  const backed = args.receipt && new Set(args.receipt.owned);
  const isBacked = (rel) => !backed || backed.has(rel);
  const now = new Date().toISOString();
  function decide(rel, current, src, old) {
    // Another source's lock outranks --force: its files are never adopted, updated or removed here.
    const folded = rel.toLowerCase();
    if (siblings.owners.has(folded)) {
      conflicts.push({ rel, kind: "file", reason: "owned-by-source", source: siblings.owners.get(folded) });
      return { entry: old, after: undefined };
    }
    // Where letter case is folded, a case-only rename finds the old file under the new name, and pruning the old
    // name would delete it. No force resolves that; uninstalling the source does.
    if (current !== null && !old && ownNames.has(folded)) {
      conflicts.push({ rel, kind: "file", reason: "renamed-by-letter-case" });
      return { entry: undefined, after: undefined };
    }
    const I = current === null ? undefined : hashBytes(current);
    // A file that still holds the bytes zak recorded before writing it is zak's own, committed or not.
    if (I && intended[rel] === I) old = { hash: I, installedAt: old?.installedAt || now, updatedAt: old?.updatedAt || now };
    // An unbacked entry is only a claim on a file of the user's. A typed --force takes it, never zak's own force.
    else if (old && current !== null && !isBacked(rel) && !args.force) {
      conflicts.push({ rel, kind: "file", reason: "unowned" });
      return { entry: old, after: undefined };
    }
    const S = src ? src.hash : undefined;
    let action = classify(S, old?.hash, I);
    if (current !== null && !old && (src || inheritedPaths.includes(rel) || intended[rel])) action = "conflict";
    // --force-owned is zak's own force for update and uninstall: it overrides edits to files this lock owns. Only a
    // typed --force may also take a file that no lock owns.
    if (action === "conflict" && uninstall && (args.force || args.forceOwned) && old && current !== null)
      action = "prune";
    if (action === "conflict" && src && (args.force || (args.forceOwned && old)))
      action = I === S ? "adopt" : "update";
    if (action === "conflict") {
      conflicts.push({ rel, kind: "file", reason: old ? "edited" : "unowned" });
      return { entry: old, after: undefined };
    }
    if (action === "prune") return { after: null };
    if (src) {
      if (action === "adopt") adopted.push(rel);
      else if (action === "unchanged") unchanged.push(rel);
      return {
        entry: record(S, old, src.kit, now),
        after: I === S ? undefined : src.content,
      };
    }
    return {};
  }
  for (const rel of rels) {
    const bytes = readBytes(destination(root, target, rel));
    snapshots.set(rel, bytes);
    const result = decide(rel, bytes, desired[rel], oldFiles[rel]);
    if (result.entry) nextFiles[rel] = result.entry;
    if (result.after !== undefined)
      operations.push({ rel, kind: "file", before: bytes, after: result.after });
  }
  const issues = [...siblings.issues],
    warnings = [];
  const stage = { root, target, prior, args, assets, wanted: hooks, uninstall, siblings, snapshots, hookOps, registerOps, legacyOps, conflicts, issues, warnings };
  let nextHooks = prior?.hooks, recheck;
  if (codex && uninstall) {
    // Unregister first so the registration never points at a removed script; a failed unregister keeps every file.
    nextHooks = planHooksJson(stage);
    if (!nextHooks) planHookAssets(stage);
  } else if (codex) {
    planHookAssets(stage);
    nextHooks = planHooksJson(stage);
    if (hooks) {
      recheck = () => hookCapIssue({ root, target, assets });
      const issue = recheck();
      if (issue) issues.push(issue);
    }
  }
  planLegacyStrip(stage);
  const explicit = !!(args.explicitKits || args.explicitSelection);
  const breaksLink = !uninstall && !!prior?.follows && explicit && !args.follow && !args.noFollow;
  if (breaksLink) warnings.push(`${target.name} no longer follows ${prior.follows}: an explicit selection was given`);
  const follows = uninstall ? prior?.follows : args.noFollow || breaksLink ? undefined : args.follow ?? prior?.follows;
  const nextLock = buildHostLock(
    target,
    kitVersion,
    uninstall ? prior?.kits || [] : kits,
    nextFiles,
    nextHooks,
    prior,
    uninstall ? prior?.selectedResources : args.selectedResources,
    follows,
  );
  // Stamp source version only on real content/ownership/kit change, not a version-only rerun.
  if (!prior || !serialize(nextLock).equals(raw || Buffer.alloc(0)))
    nextLock.kitVersion = kitVersion;
  const lockBytes =
    uninstall && !Object.keys(nextFiles).length && !nextHooks
      ? null
      : serialize(nextLock);
  // Install: ordinary files, hook files, registration, AGENTS.md migration, lock. Uninstall unregisters first.
  const ordered = uninstall ? [...registerOps, ...hookOps, ...operations, ...legacyOps] : [...operations, ...hookOps, ...registerOps, ...legacyOps];
  return {
    uninstall,
    recheck,
    kept: sharedHookHeld(siblings),
    // The bytes each write is meant to leave, for the receipt to record before the first one.
    writes: Object.fromEntries(ordered.filter((op) => op.after !== null && op.kind !== "startup-migration")
      .map((op) => [op.rel, hashBytes(op.after)])),
    // The paths of the committed lock that this run started from.
    locked: Object.keys(oldFiles),
    // What the receipt may back after this run: entries it backed before, and those this run wrote or adopted.
    owned: Object.keys(nextLock.files).filter((rel) => nextLock.files[rel] !== oldFiles[rel] || isBacked(rel)),
    operations: ordered,
    conflicts,
    issues,
    warnings,
    unchanged,
    adopted,
    snapshots,
    lockBytes,
  };
}
module.exports = { planHost };
