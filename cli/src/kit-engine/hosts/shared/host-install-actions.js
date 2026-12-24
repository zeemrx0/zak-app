/** Bounded Codex/Claude project and global lifecycle. */
const { hostTarget } = require("./host-targets");
const { globalTarget } = require("../../global/global-targets");
const { readHostLock } = require("./host-install-lock");
const { projectHostPayload } = require("./host-install-payload");
const { projectGlobalPayload } = require("../../global/global-install-payload");
const { planHost } = require("./host-install-plan");
const { applyHost } = require("./host-install-apply");
const { equalBytes, readBytes, destination, preflight } = require("./host-install-safety");
const { emit } = require("../../cli/ship-kit-report");

function runHost(root, source, kits, kitVersion, args, placement = null) {
  const target = args.global ? globalTarget(args.target) : hostTarget(args.target);
  const operationRoot = args.global ? target.rootDir : root;
  preflight(operationRoot, target, []);
  const lockState = readHostLock(operationRoot, target);
  const { raw, prior } = lockState;
  function output(result, hints = []) {
    const details = { target: target.name, ...(args.global ? { scope: "user", rootDir: target.rootDir } : {}),
      ...(placement ? { required: placement.required, local: placement.local, inherited: placement.inherited } : {}), ...result };
    const text = [`ship-kit (${target.name}): ${result.status}`];
    if (placement) text.push(`  required [${placement.required.join(", ")}], local [${placement.local.join(", ")}], inherited [${placement.inherited.join(", ")}]`);
    for (const op of result.operations || []) text.push(`  ${op.action} ${op.rel} (${op.kind})`);
    for (const conflict of result.conflicts || []) text.push(`  conflict ${conflict.rel}: ${conflict.reason}${conflict.source ? ` (${conflict.source})` : ""}`);
    for (const issue of result.issues || []) text.push(`  ${issue}`);
    for (const warning of result.warnings || []) text.push(`  warning: ${warning}`);
    const displayPath = rel => args.global ? destination(operationRoot, target, rel, true) : rel;
    const operations = (result.operations || []).map(({ action, rel }) => ({ action, rel: displayPath(rel) }));
    const counts = {};
    for (const { action } of operations) counts[action] = (counts[action] || 0) + 1;
    if (args.uninstall && result.conflicts?.length) {
      counts.keep = result.conflicts.length;
      for (const { rel } of result.conflicts) operations.push({ action: "keep", rel: displayPath(rel) });
    }
    emit(args, args.json ? details : undefined, text, {
      status: result.status, counts, operations,
      conflicts: (result.conflicts || []).map(({ rel, reason, source }) => ({ rel: displayPath(rel), reason, ...(source ? { source } : {}) })), issues: result.issues || [], warnings: result.warnings || [], hints,
      destination: operationRoot, wroteLock: result.wroteLock ?? false,
      lockStatus: !prior && args.uninstall ? "absent" : args.uninstall && result.status === "uninstalled"
        ? "removed" : result.wroteLock ? "written" : "not changed",
      ...(placement ? { required: placement.required, local: placement.local, inherited: placement.inherited } : {}),
      ...(args.global && !args.uninstall ? { required: kits, local: kits, inherited: [] } : {}),
    }, hints);
  }
  // With no lock, an uninstall still has the files of a run that failed before it wrote one.
  if (args.uninstall && !prior && !args.receipt?.intended) { output({ status: "no lock; nothing to remove" }); return; }
  const payload = args.uninstall ? {} : args.global ? projectGlobalPayload(source, target)
    : projectHostPayload(source, target.name, placement?.paths);
  const plan = planHost({ root: operationRoot, target, ...payload, ...lockState, kits, kitVersion, args });
  const report = {
    operations: plan.operations.filter((operation) => !(operation.ifLast && plan.kept)).map((operation) => ({ rel: operation.rel, kind: operation.kind, action: operation.after === null ? "remove" : operation.before === null ? "create" : "update" })),
    conflicts: plan.conflicts, issues: plan.issues, warnings: plan.warnings, adopted: plan.adopted,
    lockChange: !equalBytes(raw, plan.lockBytes), wroteLock: false,
  };
  const drift = report.operations.length || report.conflicts.length || report.issues.length || report.lockChange;
  if (args.check) { process.exitCode = drift ? 2 : 0; output({ ...report, status: drift ? "out of sync" : "in sync", inSync: !drift }); return; }
  if (args.dryRun) { output({ ...report, status: "dry-run; no files changed", wroteLock: false }); return; }
  if (!args.uninstall && (plan.conflicts.length || plan.issues.length)) { process.exitCode = 1; output({ ...report, wroteLock: false, status: "blocked; no files changed" },
    plan.conflicts.some((conflict) => conflict.reason === "unowned")
      ? [`${target.name}: an unowned file is not from this source and was kept. Move it, or pass --force to replace or remove it.`] : []); return; }
  if (readBytes(destination(operationRoot, target, target.guard, true)) !== null) throw new Error("host operation guard exists; confirm no live writer before manual recovery");
  placement?.verify();
  args.selectionVerify?.();
  // The receipt records what is about to be written before the first write, so an interrupted run keeps it.
  args.receipt?.onPlan(plan);
  if (report.operations.length || report.lockChange) applyHost(operationRoot, target, plan,
    { verify: placement?.verify, beforeApply: args.selectionVerify, onChange: args.receipt?.onChange });
  args.receipt?.onCommit(plan.owned);
  report.wroteLock = report.lockChange;
  const incomplete = plan.conflicts.length || plan.issues.length;
  process.exitCode = args.uninstall && incomplete ? 2 : 0;
  // --force removes what a lock lists. A file that no lock lists stays either way.
  const hints = args.uninstall ? plan.conflicts.some((conflict) => conflict.reason === "unowned" && prior?.files[conflict.rel])
    ? [`${target.name}: an unowned file is not from this source and was kept. Pass --force to remove it.`] : [] : [args.global
    ? `${target.name}: restart the host session to load global guidance and resources; no host settings were changed.`
    : `${target.name}: restart a trusted project session; startup/resource loading depends on host configuration. No MCP server or global config was installed.`];
  if (!args.uninstall && target.name === "codex")
    hints.push("codex: trust the zAgentKit hooks once in the Codex TUI. codex exec skips untrusted hooks, and the installer never writes config.toml.");
  output({ ...report, status: args.uninstall ? incomplete ? "incomplete removal; edited entries preserved" : "uninstalled" : drift ? "installed" : "unchanged" }, hints);
}
module.exports = { runHost };
