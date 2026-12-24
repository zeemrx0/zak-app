/** Read-only global kit verification; project ownership never includes global files. */
const fs = require("fs");
const path = require("path");
const { globalTarget } = require("./global-targets");
const { sourceName } = require("../shared/kit-source");
const { computePayload } = require("../core/install-payload");
const { projectGlobalPayload } = require("./global-install-payload");
const { readHostLock } = require("../hosts/shared/host-install-lock");
const { hashBytes } = require("../core/install-lock");
const { verifyGuidance } = require("./global-guidance-coverage");
const { destination, preflight, readBytes, unchanged } = require("../hosts/shared/host-install-safety");
const { emit } = require("../cli/ship-kit-report");

const { nativeAgentRel } = require("../shared/agent-projection");
function overlaps(a, b) {
  const within = (x, y) => x === y || x.startsWith(y + path.sep);
  return within(a, b) || within(b, a);
}
function resolvePlacement(kitsRoot, root, required, args) {
  const target = globalTarget(args.target);
  const localRoots = [path.join(root, "." + args.target)];
  if (args.target === "codex") localRoots.push(path.join(root, ".agents", "skills"));
  for (const local of localRoots)
    for (const global of [target.rootDir, target.skillsRoot])
      if (overlaps(local, global)) throw new Error("project and global installation roots overlap");
  preflight(target.rootDir, target, []);
  const snapshots = new Map();
  const roots = [target.rootDir, target.skillsRoot].map((dir) => {
    const stat = fs.existsSync(dir) ? fs.statSync(dir) : null;
    return [dir, stat ? `${stat.dev}:${stat.ino}` : null];
  });
  const capture = (rel) => {
    const file = destination(target.rootDir, target, rel, true);
    const bytes = readBytes(file);
    snapshots.set(file, bytes);
    return bytes;
  };
  const { raw, prior } = readHostLock(target.rootDir, target);
  snapshots.set(destination(target.rootDir, target, target.lock, true), raw);
  const guard = capture(target.guard);
  const issues = [];
  const source = computePayload(kitsRoot, required, args.selectedResources);
  const paths = {};
  let inherited = [];
  if (guard) issues.push("global writer guard exists; finish/recover that operation first");
  if (prior) {
    const recordedRequired = required.filter((kit) =>
      Object.values(prior.files).some((meta) => meta.kit === kit));
    const selected = [...new Set([...prior.kits, ...recordedRequired])].sort();
    const claimed = required.filter((kit) => selected.includes(kit));
    if (claimed.length) {
      const { resourceInventory, reconcileResources } = require('../shared/resource-selection');
      const inventory = computePayload(kitsRoot, selected);
      const resources = prior.selectedResources === undefined ? undefined
        : reconcileResources(prior.selectedResources, resourceInventory(inventory));
      const globalSource = computePayload(kitsRoot, selected, resources);
      const expected = projectGlobalPayload(globalSource, target);
      for (const kit of claimed) {
        const entries = Object.entries(expected.files).filter(([, meta]) => meta.kit === kit);
        for (const [rel, meta] of entries) {
          const old = prior.files[rel];
          const bytes = capture(rel);
          if (!old || old.kit !== kit || old.hash !== meta.hash || !bytes || hashBytes(bytes) !== meta.hash)
            issues.push(`global ${kit} is incomplete, edited or incompatible: ${rel}`);
        }
        for (const [rel, meta] of Object.entries(prior.files))
          if (meta.kit === kit && expected.files[rel]?.kit !== kit)
            issues.push(`global ${kit} has unexpected membership: ${rel}`);
      }
      verifyGuidance({ target, prior, expected, capture, issues });
      if (!issues.length) {
        for (const [rel, meta] of Object.entries(source))
          if (claimed.includes(meta.kit) && globalSource[rel]) paths[rel] = destination(target.rootDir, target, nativeAgentRel(target.name, rel));
        inherited = claimed.filter(kit => Object.keys(paths).some(rel => source[rel].kit === kit));
      }
    }
  }
  const local = required.filter(kit => Object.entries(source).some(([rel, meta]) => meta.kit === kit && !paths[rel]));
  const repairKits = [...new Set([...required, ...(prior?.kits || [])])].sort();
  const repair = `zak kit update --global --source ${sourceName()} --target ${args.target} --kit ${repairKits.join(",")}`;
  const verify = () => {
    preflight(target.rootDir, target, []);
    for (const [dir, identity] of roots) {
      const stat = fs.existsSync(dir) ? fs.statSync(dir) : null;
      if ((stat ? `${stat.dev}:${stat.ino}` : null) !== identity)
        throw new Error(`global root changed during operation: ${dir}`);
    }
    for (const [file, bytes] of snapshots) unchanged(file, bytes);
  };
  return { source, required, local, inherited, paths, issues, repair, verify };
}
function reportPlacementBlock(placement, args) {
  if (!placement.issues.length) return false;
  const result = { inSync: false, required: placement.required, local: placement.local,
    inherited: [], issues: placement.issues, repair: placement.repair, wroteLock: false,
    status: "blocked; no files changed" };
  process.exitCode = args.check ? 2 : args.dryRun ? 0 : 1;
  emit(args, args.json ? result : undefined, [],
    { status: result.status, counts: {}, operations: [], conflicts: [], issues: placement.issues,
      required: placement.required, local: placement.local, inherited: [],
      hints: [`Repair: ${placement.repair}`], wroteLock: false },
    args.json ? [] : [[...placement.issues, `Repair: ${placement.repair}`].join("\n")]);
  return true;
}
module.exports = { resolvePlacement, reportPlacementBlock };
