import { log } from "@clack/prompts";
import { clean, HOST_LABELS } from "./ui-session.jsx";

/** Render completed outcomes without a post-operation input loop. */
export async function renderResults(results) {
  if (!Array.isArray(results)) throw new TypeError("Results must be an array.");
  for (const result of results) {
    const warning = result.exitCode !== 0 || result.conflicts.length > 0 || result.issues?.length > 0
      || /attention|blocked|failed|incomplete|out of sync/i.test(result.status);
    const report = result.exitCode === 1 ? log.error : warning ? log.warn : log.success;
    report(clean(`${HOST_LABELS[result.target] || result.target} · ${result.operation} · ${result.scope}`));
    const lines = [];
    const row = (label, value) => lines.push(`${label.padEnd(12)} ${clean(value)}`);
    row("Status:", `${result.status.toUpperCase()}${result.exitCode ? ` (exit ${result.exitCode})` : ""}`);
    if (result.destination !== undefined) row("Destination:", result.destination);
    const symbols = { create: "(+) ", recreate: "(+) ", update: "(~) ",
      overwrite: "(~) ", prune: "(-) ", remove: "(-) ", keep: "(!) preserved: " };
    const grouped = new Map();
    for (const [action, count] of Object.entries(result.counts)) {
      const label = symbols[action] || `${action}: `;
      if (count > 0) grouped.set(label, (grouped.get(label) || 0) + count);
    }
    const counts = [...grouped].map(([label, count]) => `${label}${count}`).join(" · ");
    const proposed = /preview|dry-run/i.test(`${result.operation} ${result.status}`);
    const kits = [];
    if (result.local?.length) kits.push(`${result.local.join(", ")} (${result.scope === "Global" ? "global" : "local"})`);
    if (result.inherited?.length) kits.push(`${result.inherited.join(", ")} (inherited from global)`);
    if (!kits.length && result.required?.length) kits.push(result.required.join(", "));
    if (kits.length) row("Kits:", kits.join(" · "));
    if (counts) row(`${proposed ? "Proposed" : "Changes"}:`, counts);
    if (result.lockStatus !== undefined || result.wroteLock !== undefined)
      row("Lock:", result.lockStatus || (result.wroteLock ? "written" : "not written"));
    log.message(lines.join("\n"), { symbol: "" });
    for (const { rel, reason } of result.conflicts) log.warn(`${clean(`Preserved: ${rel}`)}\n${clean(reason)}`);
    for (const issue of result.issues || []) log.warn(clean(issue));
    for (const warning of result.warnings || []) log.warn(clean(warning));
    if (result.hints?.length) log.info(`Next steps\n${result.hints.map((hint, index) => `  ${index + 1}. ${clean(hint)}`).join("\n")}`);
  }
}
