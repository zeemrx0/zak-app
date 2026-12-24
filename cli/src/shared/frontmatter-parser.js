/** Parse the small frontmatter subset that rules and agents use: scalars, block descriptions and lists. */
// A byte order mark and blank lines may come first.
const FRONTMATTER = /^\uFEFF?(?:\s*\n)?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
/** The text from its frontmatter on, because a host looks for that at the first character. */
const fromFrontmatter = text => FRONTMATTER.test(text) ? text.slice(text.indexOf("---")) : text;

// YAML `|` keeps line breaks and `>` folds them; a blank line in a folded block stays a break.
function blockScalar(lines, folded) {
  // A reduction, because spreading a large block into Math.min overflows the stack.
  const indent = lines.reduce((least, line) =>
    line.trim() ? Math.min(least, line.length - line.trimStart().length) : least, Infinity);
  const text = lines.map(line => line.slice(indent)).join("\n").trim();
  return folded ? text.replace(/(?<!\n)\n(?!\n)/g, " ").replace(/\n\n/g, "\n") : text;
}

// A kit is untrusted: each pattern below can match a text in one way only, so a long one is read in linear time.
const QUOTE = String.raw`"[^"\\]*(?:\\[^][^"\\]*)*"|'[^']*(?:''[^']*)*'`;
const QUOTED = new RegExp(`^(?:${QUOTE})$`);
// What may stand around the items of a flow list: spaces, line breaks and comments.
const GAP = String.raw`\s*(?:(?<!\S)#[^\n]*(?:\n\s*|$))*`;
// Plain text without the characters YAML reserves in a flow list. A ` #` after it starts a comment.
const PLAIN = String.raw`[^\s"'#,[\]{}][^\s,[\]{}]*(?:\s+[^\s#,[\]{}][^\s,[\]{}]*)*`;
const FLOW_ITEM = new RegExp(String.raw`${GAP}(?:(${QUOTE}|${PLAIN})${GAP}([,\]])|\])`, "y");
const FLOW_END = new RegExp(`${GAP}$`, "y");

/** Folds a scalar that goes on over several lines: a line break is a space, and each blank line is a break. */
function fold(raw) {
  if (!raw.includes("\n")) return raw;
  const double = raw.startsWith('"');
  return raw.split("\n").map(line => line.trim()).join("\n")
    .replace(double ? /\\[^\n]|\\?\n+/g : /\n+/g, hit => {
      // In double quotes a backslash at the end of a line joins it to the next one, and `\ ` keeps a space there.
      if (!hit.endsWith("\n")) return hit === "\\ " ? " " : hit;
      const joined = hit.startsWith("\\"), blank = hit.length - (joined ? 2 : 1);
      return blank ? (double ? "\\n" : "\n").repeat(blank) : joined ? "" : " ";
    });
}

/** The raw items of a `[a, "b"]` value, which may hold line breaks and comments, or null when it is not one. */
function flowItems(raw) {
  if (!raw.startsWith("[")) return null;
  const items = [];
  for (let at = 1; ; at = FLOW_ITEM.lastIndex) {
    FLOW_ITEM.lastIndex = at;
    const match = FLOW_ITEM.exec(raw);
    if (!match) return null;
    if (match[1]) items.push(fold(match[1]));
    if (match[2] === ",") continue;
    FLOW_END.lastIndex = FLOW_ITEM.lastIndex;
    return FLOW_END.test(raw) ? items : null;
  }
}
const FLOW_COMMENT = new RegExp(String.raw`((?=["'])(?<=[[{,:]\s*)(?:${QUOTE}))|(?<!\S)#.*`, "g");
const COMMENT = new RegExp(String.raw`^(${QUOTE})|(?<!\S)#.*`, "g");
/**
 * A value without its YAML comments: a `#` at the start or after a space, outside quotes. Quotes open a scalar at the
 * start of the value, or of an item in a flow collection; elsewhere they are text, as in `Don't`.
 */
function uncomment(value) {
  return value.replace(/^[[{]/.test(value) ? FLOW_COMMENT : COMMENT, (comment, quoted) => quoted || "").trimEnd();
}

const KEY = /^([a-zA-Z][a-zA-Z0-9_-]*)\s*:\s*(?!\s)(.*)$/;
const ITEM = /^\s*-(?:\s+(?!\s)(.*))?$/;
const IGNORED = /^\s*(?:#|$)/;
const MAP_ENTRY = /:(?:\s|$)/;
const firstContent = lines => lines.findIndex(line => !IGNORED.test(line));

/**
 * { raw, invalid }: the value of one key or list item. lines[0] is what follows its `key:` or `-`. A nested map is
 * not read: raw is "" for a key, and the first line for an item.
 */
function readValue(lines, { item = false, prose = false } = {}) {
  const start = firstContent(lines);
  if (start < 0) return { raw: "", invalid: false };
  const first = lines[start].trim();
  // Quotes and brackets close a value themselves, whatever the indent of its lines.
  if (/^["'[{]/.test(first)) {
    const whole = [first, ...lines.slice(start + 1)].join("\n");
    const items = flowItems(whole);
    if (items) return { raw: `[${items.join(", ")}]`, invalid: false };
    const raw = uncomment(whole);
    if (QUOTED.test(raw) || raw.startsWith("{") && raw.endsWith("}")) return { raw: fold(raw), invalid: false };
    return { raw: uncomment(first), invalid: true };
  }
  // Any other value goes on over indented lines only.
  const stray = lines.some((line, i) => i > 0 && /^[^\s#]/.test(line));
  const block = uncomment(first).match(/^([|>])[-+0-9]*$/);
  if (block) {
    const end = lines.findIndex((line, i) => i > start && /^\S/.test(line));
    const body = lines.slice(start + 1, end < 0 ? lines.length : end);
    return { raw: JSON.stringify(blockScalar(body, block[1] === ">")), invalid: stray };
  }
  const text = uncomment([first, ...lines.slice(start + 1).filter(line => !/^\s*#|^\S/.test(line))].join("\n"));
  const [head, ...rest] = text.split("\n");
  // Descriptions often hold a `: ` that YAML wants quoted, so theirs stays text.
  if (!prose && (item || start > 0) && MAP_ENTRY.test(head)) return { raw: item ? head : "", invalid: stray };
  if (!prose && rest.some(line => MAP_ENTRY.test(line))) return { raw: head, invalid: true };
  return { raw: fold(text), invalid: stray || start > 0 && /^-(?:\s|$)/.test(first) };
}

/**
 * { fields, lists, invalid }: each field as its raw scalar or flow list (a block scalar arrives JSON-quoted), the
 * `- item` lists, and whether any line is not part of the subset.
 */
function parseFrontmatter(content) {
  const match = content.match(FRONTMATTER);
  if (!match) return null;
  const fields = {}, lists = {};
  const lines = match[1].split(/\r?\n/);
  let invalid = false;
  const read = (value, options) => {
    const result = readValue(value, options);
    invalid ||= result.invalid;
    return result.raw;
  };
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i].match(KEY);
    if (!kv) { invalid ||= !IGNORED.test(lines[i]); continue; }
    // Every line up to the next key belongs to this one, so no line is read for two keys.
    const key = kv[1], value = [kv[2]];
    while (i + 1 < lines.length && !KEY.test(lines[i + 1])) value.push(lines[++i]);
    const start = firstContent(value);
    if (start < 1 || !ITEM.test(value[start])) { fields[key] = read(value, { prose: key === "description" }); continue; }
    fields[key] = "";
    const items = [];
    for (const line of value.slice(start)) {
      const item = line.match(ITEM);
      if (item) items.push([item[1] || ""]);
      else items[items.length - 1].push(line);
    }
    lists[key] = items.map(entry => read(entry, { item: true }));
  }
  return { fields, lists, invalid };
}

function scalar(raw, errors, label) {
  if (!raw) return "";
  if (raw.startsWith('"')) {
    try {
      return JSON.parse(raw);
    } catch (_) {
      errors.push(label + ": invalid quoted scalar");
      return "";
    }
  }
  if (raw.startsWith("'") && raw.endsWith("'"))
    return raw.slice(1, -1).replace(/''/g, "'");
  return raw;
}

module.exports = { FRONTMATTER, fromFrontmatter, flowItems, parseFrontmatter, scalar };
