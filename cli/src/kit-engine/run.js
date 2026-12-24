/** One kit operation for one host, inside the zak process. */
const fs = require("node:fs");
const path = require("node:path");
const { parseArgs, resolveKits, requireKits } = require("./cli/ship-kit-cli");
const { collectKits } = require("./cli/ship-kit-interactive");
const { readInventory } = require("./cli/ship-kit-inventory");
const { emit, writeReport } = require("./cli/ship-kit-report");
const { computePayload } = require("./core/install-payload");
const { globalTarget } = require("./global/global-targets");
const { projectGlobalPayload } = require("./global/global-install-payload");
const { projectHostPayload } = require("./hosts/shared/host-install-payload");
const { resolvePlacement, reportPlacementBlock } = require("./global/global-inheritance");
const { runHost } = require("./hosts/shared/host-install-actions");
const { resolveTarget } = require("./shared/target-contract");
const { enterKitRun, kitsRoot, useKitSource, sourceName, sourceVersion } = require("./shared/kit-source");
const { restoreSelection } = require("./shared/resource-selection-state");
const { assertRootNotSymlink } = require("../shared/path-safety");

function fail(args, error, destination) {
  process.exitCode = 1;
  const errors = [`ship-kit${args.targets?.[0] ? ` (${args.targets[0]})` : ""}: ${error.message}`];
  emit(args, undefined, [], { status: "failed", counts: {}, operations: [], conflicts: [],
    issues: [error.message], hints: [], wroteLock: false, destination }, errors);
}

function installTarget(args) {
  const root = kitsRoot();
  args.selectionVerify?.();
  if (args.global) {
    const target = globalTarget(args.target);
    const kits = args.uninstall ? [] : requireKits(root, resolveKits(root, args));
    const source = args.uninstall ? null : computePayload(root, kits, args.selectedResources);
    return runHost(target.rootDir, source, kits, sourceVersion(), args);
  }
  const target = path.resolve(args.positionals[0] || process.cwd());
  const hostDir = path.join(target, "." + args.target);
  try { assertRootNotSymlink(hostDir); } catch (e) { return fail(args, e, hostDir); }
  const legacy = path.join(hostDir, "aku-lock.json");
  try { fs.lstatSync(legacy); throw new Error(`legacy install at ${legacy}: back up edits, uninstall with its trusted original installer, review retained files, then install zAgentKit; --force cannot adopt legacy ownership`); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const kits = args.uninstall ? [] : requireKits(root, resolveKits(root, args));
  const placement = args.uninstall ? null : resolvePlacement(root, target, kits, args);
  if (placement && reportPlacementBlock(placement, args)) return;
  return runHost(target, placement?.source, placement?.local || [], sourceVersion(), args, placement);
}

// The terminal UI is bundled by scripts/build/build-update-picker.cjs.
const picker = () => require("../../dist/installer/update-picker.cjs");

/**
 * Runs the operation that `argv` names for its single --target host, from the kit folders under `kitsRoot`.
 * `onPrepare(descriptor)` is awaited before any target mutation and `onResult(result)` after the operation. A throw
 * between them leaves what onPrepare recorded. Returns { code, result }; result is absent when the user cancelled.
 * `receipt` is what the caller recorded about earlier runs, absent when it vouches for every lock entry:
 * `owned` the committed lock paths, `intended` the hashes of writes whose lock was never committed. `onPlan(plan)` runs
 * right before the first write, `onChange(rel, after)` after each one, and `onCommit(owned)` once the lock is written.
 */
async function runKitHost({ kitsRoot: root, source, args: argv, env, descriptor, receipt, onPrepare, onResult,
  ui = picker }) {
  const end = enterKitRun({ kitsRoot: root, environment: env });
  const previousExitCode = process.exitCode;
  let args = {}, reported = false;
  try {
    process.exitCode = 0;
    args = parseArgs(argv);
    if (source !== undefined) useKitSource(source);
    if (args.targets?.length !== 1) throw new Error("a kit run requires one target");
    const target = args.targets[0];
    const terminal = !args.json && !!process.stdin.isTTY && !!process.stdout.isTTY;
    const visual = !args.json && !!process.stdout.isTTY;
    const operation = args.uninstall ? args.dryRun ? "Uninstall preview" : "Uninstall"
      : args.check ? "Check" : args.dryRun ? "Preview" : args.update ? "Update" : "Install";
    let session;
    const loadUi = () => {
      if (!session) { session = ui(); session.beginSession(operation); }
      return session;
    };
    if (visual) loadUi();
    let choices;
    if (terminal && !args.explicitKits && !args.explicitSelection && !args.follow && !args.noFollow && !args.uninstall) {
      choices = await collectKits(args, loadUi(), operation);
      if (!choices) return { code: 130 };
    }
    const project = path.resolve(args.positionals[0] || process.cwd());
    const views = [];
    const context = { counts: {}, operations: [], conflicts: [], issues: [], warnings: [], hints: [],
      target, operation, scope: args.global ? "Global" : "Project",
      destination: args.global ? undefined : project };
    const report = (packet) => {
      if (visual) views.push({ ...context, ...packet.view });
      else writeReport(packet);
    };
    const failed = (error) => {
      process.exitCode = 1;
      if (visual) views.push({ ...context, status: "failed", issues: [error.message], hints: error.reportHints || [] });
      else {
        console.error(`ship-kit (${target}): ${error.message}`);
        for (const hint of error.reportHints || []) console.error(hint);
      }
    };
    const finish = async () => {
      const code = process.exitCode || 0;
      for (const view of views) view.exitCode = code;
      if (visual) await loadUi().renderResults(views);
      return code;
    };
    let prepared;
    try {
      if (args.global) context.destination = globalTarget(target).rootDir;
      prepared = resolveTarget({ host: target, scope: args.global ? "global" : "project", project, env,
        source: sourceName() });
      if (descriptor && JSON.stringify(prepared) !== JSON.stringify(descriptor)) throw new Error("installer target mismatch");
    } catch (error) {
      reported = true;
      failed(error);
      await finish();
      throw error;
    }
    await onPrepare?.(prepared);
    try {
      await installTarget(restoreSelection({ ...args, target, report, receipt,
        ...(choices ? { selectedKits: choices.get(target),
          selectedResources: choices.resourcesByTarget?.get(target) || choices.resources, explicitSelection: true } : {}) },
      project));
    } catch (error) { failed(error); }
    const code = process.exitCode || 0;
    const lockPresent = fs.existsSync(prepared.lockPath);
    const result = { descriptor: prepared, exitCode: code,
      complete: code === 0 && (args.uninstall ? !lockPresent : lockPresent) };
    await onResult?.(result);
    await finish();
    return { code, result };
  } catch (error) {
    process.exitCode = 1;
    if (!reported) emit({}, undefined, [], { status: "failed", counts: {}, operations: [], conflicts: [],
      issues: [error.message], hints: [], wroteLock: false }, [`ship-kit: ${error.message}`]);
    throw error;
  } finally {
    process.exitCode = previousExitCode;
    end();
  }
}

/** Every path the source's kit installs on one host and scope. It tells what a receipt without owned paths covers. */
function kitPaths({ kitsRoot: root, source, host, scope, env }) {
  const end = enterKitRun({ kitsRoot: root, environment: env });
  try {
    useKitSource(source);
    const payload = computePayload(root, [source]);
    return Object.keys((scope === "global" ? projectGlobalPayload(payload, globalTarget(host))
      : projectHostPayload(payload, host)).files);
  } finally { end(); }
}

/** The read-only item catalog of one source, with the selection state of each --target host. */
function readKitInventory({ kitsRoot: root, source, args, env }) {
  const end = enterKitRun({ kitsRoot: root, environment: env });
  try {
    if (source !== undefined) useKitSource(source);
    return readInventory(parseArgs([...args, "--inventory", "--json"]));
  } catch (error) {
    throw new Error(`ship-kit: ${error.message}`, { cause: error });
  } finally { end(); }
}

module.exports = { runKitHost, readKitInventory, kitPaths };
