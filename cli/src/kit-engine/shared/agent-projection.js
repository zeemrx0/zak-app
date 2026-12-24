/** Standalone native worker definitions; model/effort stay in user host config. */
const { FRONTMATTER, fromFrontmatter, parseFrontmatter, scalar } = require("../../shared/frontmatter-parser");
const { agentName } = require("../../shared/kit-layout");
function nativeAgentRel(name, rel) {
  return name === "codex" && rel.startsWith("agents/")
    ? rel.replace(/\.md$/, ".toml") : rel;
}
// JSON escapes are valid in a TOML basic string, except that JSON leaves DEL raw and can write a lone surrogate.
const toml = (value) => JSON.stringify(value.toWellFormed()).replaceAll("\u007f", "\\u007f");
function projectAgent(text, name) {
  if (name !== "codex") return fromFrontmatter(text);
  const agent = agentName(text);
  if (!agent) throw new Error("invalid agent metadata: agent name");
  const description = scalar(parseFrontmatter(text).fields.description, [], "agent description") || agent;
  const body = text.replace(FRONTMATTER, "").trim();
  return `name = ${toml(agent)}\ndescription = ${toml(description)}\ndeveloper_instructions = ${toml(body)}\n`;
}
module.exports = { nativeAgentRel, projectAgent };
