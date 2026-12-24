/** Read-only inventory of selectable items, their requirements and per-host selection state. */
const path = require("node:path");
const { availableKits, computePayload } = require("../core/install-payload");
const { hashBytes } = require("../core/install-lock");
const { readKit } = require("../../shared/kit-layout");
const { sourceName, sourceVersion, kitsRoot } = require("../shared/kit-source");
const { resourceInventory, reconcileResources } = require("../shared/resource-selection");
const { installedSelection, ownedResources } = require("../shared/resource-selection-state");
const EMPTY = { installed: false, kits: [], saved: false, selected: [], follows: null };

function hostState(args, target, root, inventory) {
  try {
    const prior = installedSelection(args, target, root);
    if (!prior) return { ...EMPTY, error: null };
    const saved = prior.selectedResources !== undefined;
    return { installed: true, kits: [...prior.kits].sort(), saved,
      selected: saved ? reconcileResources(prior.selectedResources, inventory) : ownedResources(prior, inventory, target),
      follows: prior.follows ?? null, error: null };
  } catch (error) {
    return { ...EMPTY, error: error.message };
  }
}

function readInventory(args) {
  const KIT = kitsRoot();
  const ids = availableKits(KIT);
  const inventory = resourceInventory(computePayload(KIT, ids));
  const items = inventory.map(({ id, kit, category, label, requires }) => ({ id, kit, category, label, requires }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const root = path.resolve(args.positionals[0] || process.cwd());
  const hosts = Object.fromEntries(args.targets.map(target => [target, hostState(args, target, root, inventory)]));
  return {
    schema: 2,
    source: { name: sourceName(), version: sourceVersion() },
    scope: args.global ? "global" : "project",
    kits: ids.map(id => readKit(KIT, id)),
    items,
    digest: hashBytes(Buffer.from(JSON.stringify(items))),
    hosts,
  };
}
module.exports = { readInventory };
