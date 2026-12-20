"use strict";

// The Git-only subset of z-unity-setup's templates.cjs protocol. Keep the same
// filenames, markers and SHA-256 hashes so installing the skill needs no migration.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");

const dir = path.join(process.env.Z_TEMPLATES_DIR || path.join(os.homedir(), ".zak/templates"), "z-unity-setup");
const templates = [
  ["gitignore", "Git ignore", "Rules for the root .gitignore file.", "z-unity-ignore"],
  ["git-exclude", "Local exclude", "Local rules for .git/info/exclude.", "z-unity-exclude"],
  ["gitattributes-lfs", "LFS attributes", "Git LFS rules for binary assets in .gitattributes.", "z-unity-lfs"],
  ["gitattributes-merge", "Merge attributes", "UnityYAMLMerge rules in .gitattributes.", "z-unity-merge"],
].map(([name, label, description, marker]) => ({ name, label, description, marker, format: "text" }));

// Refuse symlinks anywhere in the override path. A bad override must not hide
// the other templates or be followed by a read, write or reset.
function inspect(file) {
  const absolute = path.resolve(file);
  let cursor = path.parse(absolute).root;
  for (const part of absolute.slice(cursor.length).split(path.sep)) {
    cursor = path.join(cursor, part);
    const stat = fs.lstatSync(cursor, { throwIfNoEntry: false });
    if (!stat) return { overridden: false };
    if (stat.isSymbolicLink()) return { overridden: false, error: `Symlink refused: ${cursor}` };
    if (cursor === absolute ? !stat.isFile() : !stat.isDirectory()) {
      return { overridden: false, error: `Path conflict: ${cursor}` };
    }
  }
  return { overridden: true };
}

function validate({ marker, name }, content) {
  if (content.includes(`# BEGIN ${marker}`) || content.includes(`# END ${marker}`)) {
    return "Template contains ownership markers";
  }
  if (name === "gitattributes-merge") {
    const rules = content.split(/\r?\n/).filter(line => line && !line.startsWith("#"));
    if (!rules.length || rules.some(line => !/^\*\.[A-Za-z0-9]+ merge=unityyamlmerge$/.test(line))) {
      return "Merge template must contain *.extension merge=unityyamlmerge rules";
    }
  }
}

const hash = bytes => bytes === null ? null : createHash("sha256").update(bytes).digest("hex");
const invalid = error => ({ status: 422, errors: [error] });

function run(command) {
  if (command === "list") {
    return { dir, templates: templates.map(({ marker, ...item }) => ({
      ...item, overridden: inspect(path.join(dir, item.name)).overridden,
    })) };
  }
  if (!["get", "save", "reset"].includes(command)) throw new Error("Unknown template command");
  const input = fs.readFileSync(0, "utf8");
  if (input.length > 1 << 20) throw new Error("input too large");
  const body = JSON.parse(input);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("input must be an object");
  const { name, content, baseHash } = body;
  const item = templates.find(entry => entry.name === name);
  if (!item) {
    if (command === "get") throw new Error(`Unknown template: ${name}`);
    return invalid(`Unknown template: ${name}`);
  }
  const file = path.join(dir, name);
  const { overridden, error } = inspect(file);
  const bytes = overridden ? fs.readFileSync(file) : null;
  if (command === "get") {
    const bundled = fs.readFileSync(path.join(__dirname, name), "utf8");
    return {
      name, format: item.format, path: file, overridden, content: overridden ? bytes.toString("utf8") : bundled,
      default: bundled, hash: hash(bytes), warning: error,
    };
  }
  if (error) return invalid(error);
  if (baseHash !== null && typeof baseHash !== "string") throw new Error("baseHash must be a string or null");
  if (hash(bytes) !== baseHash) return { status: 409, error: "template changed on disk" };
  if (command === "reset") {
    if (overridden) fs.unlinkSync(file);
    return { status: 200, ok: true, path: file, hash: null };
  }

  if (typeof content !== "string") throw new Error("content must be a string");
  const problem = validate(item, content);
  if (problem) return invalid(problem);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const check = inspect(file);
  if (check.error) return invalid(check.error);
  const temp = `${file}.z-write-${randomUUID()}`;
  try {
    fs.writeFileSync(temp, content, { flag: "wx", mode: 0o600 });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
  return { status: 200, ok: true, path: file, hash: hash(content) };
}

try {
  console.log(JSON.stringify(run(process.argv[2])));
} catch (error) {
  console.log(JSON.stringify({ ok: false, error: error.message }));
  process.exitCode = 1;
}
