const { availableKits }=require("../core/install-payload");
const { normalizeResources }=require("../shared/resource-selection");
const { scopedKit }=require("../shared/kit-source");
const HOSTS = ["claude", "codex"];
const REMOVED_HOSTS = { omp: ["OMP", ".omp/"], pi: ["Pi", ".pi/"] };
function removedHostError(name) {
  const [label, dir] = REMOVED_HOSTS[name];
  return new Error(`${label} support was removed in zAgentKit 0.7.0; supported targets: claude, codex. Remove an existing ${dir} install with zAgentKit 0.6.x or delete it manually.`);
}
function parseArgs(argv) {
  const args = { positionals: [], kit: [], noKit: [] };
  const selected = [];
  for (let i = 0; i < argv.length; i++) {
    const value = argv[i];
    if (value === "--target") {
      if (args.targets) throw new Error("--target may be supplied only once");
      args.targets = (argv[++i] || "").split(",");
      for (const target of args.targets) if (Object.hasOwn(REMOVED_HOSTS, target)) throw removedHostError(target);
      if (args.targets.some((target) => !["codex", "claude"].includes(target)))
        throw new Error("--target requires comma-separated codex or claude (no empty names)");
      args.targets = [...new Set(args.targets)];
    } else if (value === "--global" || value === "-g") args.global = true;
    else if (value === "--check") args.check = true;
    else if (value === "--update") args.update = true;
    else if (value === "--uninstall") args.uninstall = true;
    else if (value === "--dry-run") args.dryRun = true;
    else if (value === "--force") args.force = true;
    else if (value === "--force-owned") args.forceOwned = true;
    else if (value === "--json") args.json = true;
    else if (value === "-h" || value === "--help") args.help = true;
    else if (value === "--kit" || value === "--no-kit") {
      args.explicitKits = true;
      args[value === "--kit" ? "kit" : "noKit"].push(...(argv[++i] || "").split(",").filter(Boolean));
    }
    else if (value === "--select") {
      args.selectFlag = true;
      selected.push(...(argv[++i] || "").split(",").filter(Boolean));
    }
    else if (value === "--follow") {
      if (args.follow) throw new Error("--follow may be supplied only once");
      args.follow = argv[++i];
      if (!HOSTS.includes(args.follow)) throw new Error("--follow requires claude or codex");
    }
    else if (value === "--no-follow") args.noFollow = true;
    else if (value === "--inventory") args.inventory = true;
    else if (value === "--source-name") {
      if (args.sourceName) throw new Error("--source-name may be supplied only once");
      args.sourceName = argv[++i];
      if (!args.sourceName || args.sourceName.startsWith("-")) throw new Error("--source-name requires a kit id");
    }
    else if (value.startsWith("-")) throw new Error("unknown flag: " + value);
    else args.positionals.push(value);
  }
  if ([args.check, args.update, args.uninstall].filter(Boolean).length > 1)
    throw new Error("choose at most one of --check / --update / --uninstall");
  if (args.positionals.length > 1) throw new Error("expected at most one repository path");
  if (args.global && args.positionals.length)
    throw new Error("--global cannot be combined with a repository path");
  validateSelection(args, selected);
  return args;
}
function validateSelection(args, selected) {
  const lifecycle = args.check || args.update || args.uninstall || args.dryRun || args.force;
  if (args.selectFlag) {
    if (!selected.length) throw new Error("--select needs at least one item; use --uninstall to remove the kits");
    if (args.explicitKits) throw new Error("--select cannot be combined with --kit or --no-kit");
    if (args.check || args.uninstall) throw new Error("--select cannot be combined with --check or --uninstall");
    args.selectedResources = normalizeResources(selected);
    args.selectedKits = [...new Set(args.selectedResources.map(id => id.split("/")[0]))].sort();
    args.explicitSelection = true;
  }
  delete args.selectFlag;
  if (args.follow && args.noFollow) throw new Error("--follow and --no-follow are mutually exclusive");
  if ((args.follow || args.noFollow) && args.uninstall)
    throw new Error("--follow and --no-follow cannot be combined with --uninstall");
  if (args.follow && (args.targets?.length !== 1 || args.targets[0] === args.follow))
    throw new Error("--follow needs exactly one --target, different from the followed host");
  if (!args.inventory) return;
  if (!args.json || !args.targets) throw new Error("--inventory requires --json and --target");
  if (lifecycle || args.selectedResources || args.explicitKits || args.follow || args.noFollow)
    throw new Error("--inventory cannot be combined with lifecycle, selection or follow flags");
}
/** Kits chosen by flags or by an earlier selection; there are no defaults. */
function resolveKits(kitsRoot, args) {
  const valid = availableKits(kitsRoot);
  for (const kit of [...args.kit, ...args.noKit, ...(args.selectedKits || [])]) {
    if (!valid.includes(kit))
      throw new Error(`unknown kit ${kit} (available: ${valid.join(", ") || "none"})`);
  }
  const selected = new Set(args.selectedKits || []);
  for (const kit of args.kit) selected.add(kit);
  for (const kit of args.noKit) selected.delete(kit);
  // A single-kit source implies its kit when nothing else chose one.
  const implied = scopedKit();
  if (implied && !selected.size && !args.noKit.length && !args.selectedKits?.length) selected.add(implied);
  return [...selected].sort();
}
/** Fail an install that selects no kit, before any target or pin is touched. */
function requireKits(kitsRoot, kits) {
  if (kits.length) return kits;
  throw new Error(`no kits selected; pass --kit <ids> (available: ${availableKits(kitsRoot).join(", ") || "none"})`);
}
module.exports={parseArgs,resolveKits,requireKits};
