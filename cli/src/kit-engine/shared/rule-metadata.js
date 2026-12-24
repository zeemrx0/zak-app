/** How one rule loads, read from its frontmatter. A kit is untrusted: nothing here throws on its content. */
const path = require("node:path");
const { FRONTMATTER, flowItems, parseFrontmatter, scalar } = require("../../shared/frontmatter-parser");

// The Codex hook context holds one line per description, so a kit's text may not break it.
const oneLine = value => value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim();
const clip = value => Array.from(value).slice(0, 200).join("");
const namedPaths = paths => paths.map(value => JSON.stringify(value)).join(", ");

/** A list field: a flow list or `- item` lines. null when the field is absent or empty. */
function listField(fm, key, errors) {
  const raw = fm.fields[key];
  if (raw === undefined) return null;
  const items = raw ? flowItems(raw) : fm.lists[key] || [];
  const values = items ? items.map(item => scalar(item, errors, key)) : scalar(raw, errors, key);
  return Array.isArray(values) && !values.length ? null : values;
}
// `globs` values that YAML reads as a map, a null or a boolean, not as text.
const NOT_TEXT = /^(?:\{|(?:~|null|true|false)$)/i;
/** The globs of a comma-separated string. A comma inside braces belongs to its glob. */
function splitGlobs(value) {
  const globs = [""];
  let depth = 0;
  for (const char of value) {
    if (!depth && (char === "," || char === "\n")) { globs.push(""); continue; }
    if (char === "{") depth++;
    else if (char === "}" && depth) depth--;
    globs[globs.length - 1] += char;
  }
  return globs.map(glob => glob.trim()).filter(Boolean);
}
const isStringList = values => Array.isArray(values) && values.every(value => typeof value === "string" && value);

/** The description of a rule that gives none: its first heading, else its file name. */
function fallbackDescription(text, rel) {
  const line = text.replace(FRONTMATTER, "").match(/^#{1,6}[ \t]+(.*)$/m)?.[1] || "";
  // Closing hashes and spaces go by a scan: a pattern for them retries at every space of a long line.
  let end = line.length;
  while (end && " \t#".includes(line[end - 1])) end--;
  return line.slice(0, end) || path.posix.basename(rel, ".md");
}

/**
 * { scope, globs?, paths?, description }. scope is "always" (also for no or unreadable frontmatter), "globs",
 * "paths" (a Claude rule that stays as written), or "described" (alwaysApply is set, but not true, and names no
 * files). description is "" when the rule gives none.
 */
function ruleMetadata(text) {
  const fm = parseFrontmatter(text);
  if (!fm || fm.invalid) return { scope: "always", description: "" };
  const errors = [];
  const description = oneLine(scalar(fm.fields.description, errors, "description"));
  const always = { scope: "always", description };
  if (scalar(fm.fields.alwaysApply, errors, "alwaysApply").toLowerCase() === "true") return always;
  let globs = listField(fm, "globs", errors);
  if (typeof globs === "string" && !NOT_TEXT.test(fm.fields.globs)) globs = splitGlobs(globs);
  let paths = listField(fm, "paths", errors);
  if (typeof paths === "string") paths = [paths];
  if (errors.length || (globs && !isStringList(globs)) || (paths && !isStringList(paths))) return always;
  if (globs?.length) return { scope: "globs", globs, description };
  if (paths) return { scope: "paths", paths: paths.map(oneLine), description };
  return fm.fields.alwaysApply ? { scope: "described", description } : always;
}

module.exports = { ruleMetadata, fallbackDescription, namedPaths, oneLine, clip };
