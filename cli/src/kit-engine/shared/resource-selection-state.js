/** Read selection intent without mutating a host; explicit kit flags retain full-kit semantics. */
const { kitsRoot } = require('./kit-source');
const { globalTarget } = require('../global/global-targets');
const { hostTarget } = require('../hosts/shared/host-targets');
const { readHostLock } = require('../hosts/shared/host-install-lock');
const { destination, unchanged } = require('../hosts/shared/host-install-safety');
function selectionSnapshot(args, target, root) {
  let host, lockRoot;
  if (args.global) { host = globalTarget(target); lockRoot = host.rootDir; }
  else { host = hostTarget(target); lockRoot = root; }
  const state = readHostLock(lockRoot, host);
  return { prior: state.prior, verify: () => {
    unchanged(destination(lockRoot, host, host.lock, true), state.raw);
  } };
}
function installedSelection(args, target, root) {
  return selectionSnapshot(args, target, root).prior;
}
function restoreSelection(args, root) {
  if (args.uninstall) return args;
  // --no-kit alone narrows the installed kits, so only --kit and --select replace the selection.
  const explicit = args.kit?.length > 0 || args.selectedResources !== undefined;
  if (explicit && !args.follow) return args;
  const own = selectionSnapshot(args, args.target, root);
  // --no-follow keeps what is in effect: resolve through the source, then drop the link.
  const sourceName = args.follow || own.prior?.follows;
  const source = sourceName ? selectionSnapshot(args, sourceName, root) : null;
  if (!args.noFollow && source?.prior?.follows === args.target)
    throw new Error(`follow cycle between ${[sourceName, args.target].sort().join(' and ')}`);
  if (args.follow && !explicit && !source.prior)
    throw new Error(`cannot follow ${sourceName}: it is not installed here`);
  const verify = () => { own.verify(); source?.verify(); };
  if (explicit) {
    if (!(args.follow && args.explicitKits && args.selectedResources === undefined)) return { ...args, selectionVerify: verify };
    // The follower takes the kits its source resolves.
    const { resolveKits } = require('../cli/ship-kit-cli');
    const selectedKits = resolveKits(kitsRoot(), { ...args, target: sourceName, selectedKits: undefined });
    return { ...args, kit: [], noKit: [], selectedKits, selectionVerify: verify };
  }
  const lock = source?.prior || own.prior;
  const { availableKits, computePayload } = require('../core/install-payload');
  const kits = availableKits(kitsRoot());
  if (lock?.selectedResources === undefined) {
    // Without a followed source, a host keeps the kits its own lock records.
    if (!lock) return args;
    return { ...args, selectionVerify: verify, selectedKits: [...lock.kits].filter(kit => kits.includes(kit)).sort() };
  }
  const { resourceInventory, reconcileResources } = require('./resource-selection');
  const selectedResources = reconcileResources(lock.selectedResources, resourceInventory(computePayload(kitsRoot(), kits)));
  const recordedKits = lock.selectedResources.length
    ? lock.selectedResources.map(id => id.split('/')[0]) : lock.kits;
  return { ...args, selectedResources, selectionVerify: verify,
    selectedKits: [...new Set(recordedKits)].filter(kit => kits.includes(kit)).sort() };
}
function ownedResources(prior, inventory, target) {
  if (!prior) return [];
  const { reconcileResources } = require('./resource-selection');
  if (prior.selectedResources !== undefined) return reconcileResources(prior.selectedResources, inventory);
  const { nativeAgentRel } = require('./agent-projection');
  const files = new Set(Object.keys(prior.files).map(rel => rel.replace(/^(?:\.[^/]+\/)?(?:z-(?=rules\/))?/, '')));
  return inventory.filter(item => item.files.some(rel => files.has(nativeAgentRel(target, rel)))).map(item => item.id);
}
module.exports = { installedSelection, restoreSelection, ownedResources };
