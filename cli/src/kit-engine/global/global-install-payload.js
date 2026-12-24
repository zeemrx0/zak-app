/** User-scope projections reuse native project adapters and preserve binary bytes. */
const path = require("path");
const { hashBytes } = require("../core/install-lock");
const { projectHostPayload } = require("../hosts/shared/host-install-payload");
const { RELATIVE_PATHS } = require("../hosts/shared/codex-hook-assets");

function projectGlobalPayload(source, target) {
  if (!target || target.scope !== "user" || !path.isAbsolute(target.rootDir) || !path.isAbsolute(target.skillsRoot))
    throw new Error("invalid global target descriptor");
  const files = {};
  const ruleRoot = path.join(target.rootDir, target.rules);
  function add(key, content, kit) {
    files[key] = { content, hash: hashBytes(content), ...(kit ? { kit } : {}) };
  }
  function adapt(bytes, rel, replacements) {
    if (!rel.endsWith(".md") && !(target.name === "codex" &&
        rel.startsWith(".codex/agents/") && rel.endsWith(".toml"))) return bytes;
    let text = bytes.toString("utf8");
    const serializedAgent = target.name === "codex" &&
      rel.startsWith(".codex/agents/") && rel.endsWith(".toml");
    const encode = value => serializedAgent ? JSON.stringify(value).slice(1, -1) : value;
    for (const [from, to] of replacements) text = text.replaceAll(encode(from), encode(to));
    return Buffer.from(text);
  }
  const projected = projectHostPayload(source, target.name);
  const native = projected.target;
  const replacements = [
    [native.skills + "/", target.skillsRoot + "/"],
    [native.rules + "/", ruleRoot + "/"],
    [RELATIVE_PATHS,
      "Installed skill and rulebook paths below are absolute user-level paths; project configuration remains project-local."],
  ];
  for (const [rel, entry] of Object.entries(projected.files)) {
    let key;
    if (rel.startsWith(native.skills + "/")) key = "skills/" + rel.slice(native.skills.length + 1);
    else if (rel.startsWith(native.rules + "/")) key = "rules/" + rel.slice(native.rules.length + 1);
    else if (rel.startsWith(native.agents + "/")) key = "agents/" + rel.slice(native.agents.length + 1);
    else if (rel.startsWith(native.root + "/z-hooks/")) key = rel.slice(native.root.length + 1);
    else throw new Error(`unmapped global projection path: ${rel}`);
    add(key, adapt(entry.content, rel, replacements), entry.kit);
  }
  return { files, hooks: projected.hooks };
}
module.exports = { projectGlobalPayload };
