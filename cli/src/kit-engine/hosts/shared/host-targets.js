/** Native project discovery and explicit ownership boundaries for new hosts. */
const { isSafeKey } = require("../../core/install-lock");
const { ITEM_NAME } = require("../../../shared/kit-layout");

const contract = require("../../shared/target-contract");
const { sourceName } = require("../../shared/kit-source");
const hostTarget = (name) => contract.hostTarget(name, sourceName());
const HOOK_FILE = /^z-hooks\/(inject-context\.cjs|context\/(_shared|[a-z][a-z0-9-]*)\.md)$/;
function ownsHookFile(target, rel) {
  const base = target.scope === "user" ? "" : `${target.root}/`;
  return rel.startsWith(base) && HOOK_FILE.test(rel.slice(base.length));
}
/** Whether a path is one of the generated hook files. Their ownership is a signature, never an ordinary lock entry. */
const isGeneratedHookPath = (target, rel) => target.name === "codex" && ownsHookFile(target, rel);
// The shape of a path only: a safe key inside the target's skills, rules or agents folder. The lock and its
// hashes decide which of those files a source owns.
function ownsFile(target, rel) {
  if (!isSafeKey(rel)) return false;
  if (target.name === "codex" && ownsHookFile(target, rel)) return true;
  const user = target.scope === "user";
  const folders = { skills: user ? "skills" : target.skills, rules: user ? "rules" : target.rules,
    agents: user ? "agents" : target.agents };
  const kind = Object.keys(folders).find((key) => rel.startsWith(`${folders[key]}/`));
  if (!kind) return false;
  const parts = rel.slice(folders[kind].length + 1).split("/");
  if (!ITEM_NAME.test(parts[0])) return false;
  if (parts.length > 1) return true;
  if (kind === "skills") return false;
  return parts[0].endsWith(kind === "agents" && target.name === "codex" ? ".toml" : ".md");
}
module.exports = { hostTarget, ownsFile, isGeneratedHookPath };
