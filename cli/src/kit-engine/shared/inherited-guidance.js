/** Scope-aware paths and startup wiring, without copying inherited kit bodies. */
const fs = require("fs");
const { ruleMetadata, namedPaths } = require("./rule-metadata");
function rewriteInherited(text, paths, localPath) {
  for (const [rel, absolute] of Object.entries(paths))
    text = text.replaceAll(localPath(rel), absolute);
  return text;
}
function inheritedRule(rel, meta, absolute) {
  const { scope, paths } = ruleMetadata(fs.readFileSync(meta.srcAbs, "utf8"));
  const name = rel.slice(6, -3);
  if (scope === "always")
    return `Always apply ${absolute}: read it at session start, before your first task. ` +
      `This is the inherited ${meta.kit} rule ${name}; it is required guidance, not an optional link.`;
  const files = scope === "paths" ? `, or before you work on files that match ${namedPaths(paths)}` : "";
  return `Before the task described by this rulebook${files}, read and apply the inherited ${meta.kit} rule ${JSON.stringify(absolute)}. ` +
    `Rule: ${name}. This is required guidance, not an optional link.`;
}
module.exports = { rewriteInherited, inheritedRule };
