const path = require("node:path");
const { kitsRoot } = require("../shared/kit-source");
const { availableKits, computePayload } = require("../core/install-payload");
const { resourceInventory } = require("../shared/resource-selection");
const { installedSelection, ownedResources } = require("../shared/resource-selection-state");
const { resolveKits } = require("./ship-kit-cli");
const { globalTarget } = require("../global/global-targets");
const { hostTarget } = require("../hosts/shared/host-targets");
const { readHostLock } = require("../hosts/shared/host-install-lock");

function installedKits(args, target, root) {
  try {
    if (args.global) {
      const host = globalTarget(target);
      return readHostLock(host.rootDir, host).prior?.kits;
    }
    return readHostLock(root, hostTarget(target)).prior?.kits;
  } catch {
    // Informational only: the real lifecycle reports corrupt/unsafe locks per host.
    return undefined;
  }
}

async function collectKits(args, ui, operation) {
  const KIT = kitsRoot();
  const choices = new Map();
  const root = path.resolve(args.positionals[0] || process.cwd());
  const kits = availableKits(KIT).map(id => ({ id, label: id }));
  const installed = [...new Set(args.targets.flatMap(target => installedKits(args, target, root) || []))];
  let selected;
  if (ui.selectResources) {
    const inventory = resourceInventory(computePayload(KIT, kits.map(kit => kit.id)));
    const priors = args.targets.map(target => installedSelection(args, target, root));
    const owned = priors.map((prior, index) => ownedResources(prior, inventory, args.targets[index]));
    const installedResources = priors.some(prior => prior) ? [...new Set(owned.flat())] : undefined;
    const installedOnly = args.update || args.check || /^Update|^Check/.test(operation);
    const eligible = new Set(installedResources || []);
    const candidates = installedOnly ? inventory.filter(item => eligible.has(item.id)) : inventory;
    const candidateKits = installedOnly ? kits.filter(kit => candidates.some(item => item.kit === kit.id)) : kits;
    const resources = installedOnly && !candidates.length ? [] : await ui.selectResources({
      inventory: candidates, dependencyInventory: inventory, kits: candidateKits, installedResources,
      targets: args.targets, scope: args.global ? "Global" : "Project", operation });
    if (resources === null) return null;
    choices.resources = resources;
    if (installedOnly) choices.resourcesByTarget = new Map(args.targets.map((target, index) => {
      const eligible = new Set(owned[index]);
      return [target, resources.filter(id => eligible.has(id))];
    }));
    selected = [...new Set(resources.map(id => id.split('/')[0]))];
  } else {
    selected = await ui.selectKits({
      targets: args.targets, scope: args.global ? "Global" : "Project", operation, kits: args.update || args.check ? kits.filter(kit => installed.includes(kit.id)) : kits,
      installed,
    });
    if (selected === null) return null;
  }
  for (const target of args.targets) {
    const selectedKits = choices.resourcesByTarget
      ? [...new Set(choices.resourcesByTarget.get(target).map(id => id.split('/')[0]))] : selected;
    choices.set(target, resolveKits(KIT, { ...args, target, selectedKits }));
  }
  return choices;
}
module.exports = { collectKits };
