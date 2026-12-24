/** Byte-oriented projections; shared kit remains the only content source. */
const fs = require("fs");
const { hashBytes } = require("../../core/install-lock");
const { hostTarget } = require("./host-targets");
const { hookRels, scriptBytes, SIGNATURES, RELATIVE_PATHS } = require("./codex-hook-assets");
const { FRONTMATTER, fromFrontmatter } = require("../../../shared/frontmatter-parser");
const { ruleMetadata, fallbackDescription, namedPaths, oneLine, clip } = require("../../shared/rule-metadata");
const { rewriteInherited, inheritedRule } = require("../../shared/inherited-guidance");
const { nativeAgentRel, projectAgent } = require("../../shared/agent-projection");
const strip = (text) => text.replace(FRONTMATTER, "").trim();
// Claude loads frontmatter-free rules every session; globs become its native `paths:` scope.
function claudeRule({ scope, globs }, body, whole) {
  if (scope === "paths") return fromFrontmatter(whole);
  if (scope !== "globs") return body;
  return `---\npaths:\n${globs.map((glob) => `  - ${JSON.stringify(glob)}`).join("\n")}\n---\n\n${body}`;
}
const LINK = /\b(skill|rule):\/\/([A-Za-z0-9_][\w.-]*(?:\/[\w.-]+)*)/g;

function projectHostPayload(source, name, paths = {}) {
  const target = hostTarget(name);
  const files = {};
  const destination = (rel) => rel.startsWith("agents/")
    ? `${target.root}/${nativeAgentRel(name, rel)}`
    : rel.startsWith("skills/")
      ? `${target.skills}/${rel.slice(7)}`
      : `${target.rules}/${rel.slice(6)}`;
  function adapt(text) {
    return rewriteInherited(text
      .replace(LINK, (all, kind, found) => {
        const rel = (id) => (kind === "rule" ? [`rules/${id}.md`, ...(id.endsWith(".md") ? [`rules/${id}`] : [])]
          : [`skills/${id}${id.includes("/") ? "" : "/SKILL.md"}`]).find((name) => source[name]);
        // The exact name wins; otherwise a trailing dot ends the sentence that holds the link.
        const id = rel(found) ? found : found.replace(/(?<!\.)\.+$/, "");
        return (rel(id) ? destination(rel(id)) : `${id} (only available when its kit is installed)`) + found.slice(id.length);
      })
      .replaceAll("skill://<name>", `${target.skills}/<name>/SKILL.md`)
      .replaceAll("rule://<name>", `${target.rules}/<name>.md`)
      .replace(/\/skill:(?=[A-Za-z0-9_])/g, () => target.invocation), paths, destination);
  }
  // Wording that some shipped skills need on these hosts. Rules and agents keep their prose.
  const reword = (text) => text
    .replaceAll("automatic activation bridge", "task-routing guidance")
    .replaceAll("automatic C# activation bridge", "C# task-routing guidance")
    .replaceAll("automatic bridge for **/*.cs work", "task-routing guidance for **/*.cs work");
  const taken = new Set();
  function add(rel, content, kit) {
    // Codex turns an agent .md into .toml, which a kit file may already be named.
    if (taken.has(rel.toLowerCase())) throw new Error(`two kit files install to ${rel}`);
    taken.add(rel.toLowerCase());
    files[rel] = {
      content,
      hash: hashBytes(content),
      ...(kit ? { kit } : {}),
    };
  }
  for (const [rel, meta] of Object.entries(source)) {
    if (paths[rel]) continue;
    let bytes = fs.readFileSync(meta.srcAbs);
    if (rel.endsWith(".md")) {
      const text = bytes.toString("utf8");
      const linked = adapt(rel.startsWith("rules/") ? strip(text) : text);
      const adapted = rel.startsWith("skills/") ? reword(linked) : linked;
      bytes = Buffer.from(rel.startsWith("agents/") ? projectAgent(adapted, name)
        : name === "claude" && rel.startsWith("rules/") ? claudeRule(ruleMetadata(text), adapted, adapt(text)) : adapted);
    }
    add(destination(rel), bytes, meta.kit);
  }
  const inheritedPaths = Object.keys(paths).map(destination);
  // Claude loads its rules natively; the Codex target delivers startup guidance through its context hook.
  if (name === "claude") return { target, files, hooks: false, inheritedPaths };
  const rels = hookRels(target);
  const preamble = [
    RELATIVE_PATHS,
    "Read the referenced rules and skills before relevant tasks.",
    "Task routing is instruction-based, not a tool-enforced policy. Bind capabilities only to available tools.",
  ].join("\n");
  add(rels.shared, Buffer.from(SIGNATURES.context + preamble + "\n"));
  add(rels.script, scriptBytes());
  const sections = [];
  for (const rel of Object.keys(source)
    .filter((x) => x.startsWith("rules/") && x.endsWith(".md"))
    .sort()) {
    if (paths[rel]) {
      sections.push(inheritedRule(rel, source[rel], paths[rel]));
      continue;
    }
    const text = fs.readFileSync(source[rel].srcAbs, "utf8");
    const meta = ruleMetadata(text);
    const description = meta.description ? oneLine(adapt(meta.description))
      : clip(oneLine(adapt(fallbackDescription(text, rel))));
    if (meta.scope === "always") {
      sections.push(`${description}\nAlways apply ${destination(rel)}: read it at session start, before your first task.`);
      continue;
    }
    const files = meta.scope === "paths" ? `, or before you work on files that match ${namedPaths(meta.paths)}` : "";
    sections.push(`${description}\nBefore that task${files}, read and apply ${destination(rel)}.`);
  }
  if (sections.length) add(rels.context, Buffer.from(SIGNATURES.context + sections.join("\n\n") + "\n"));
  return { target, files, hooks: true, inheritedPaths };
}
module.exports = { projectHostPayload };
