const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { sandbox, ship, cleanup } = require("./helpers/ship-sandbox.cjs");
const SOURCE = "z-agent-kit";
const OTHER = "other-kit";
const hash = (buf) => "sha256:" + crypto.createHash("sha256").update(buf).digest("hex");

/** Rel path (project lock key) that the general kit installs on Claude. */
function ownedKey() {
  const probe = sandbox();
  try {
    assert.equal(ship(probe, ["--target", "claude", "--kit", "general"]).code, 0);
    const lock = JSON.parse(fs.readFileSync(path.join(probe, ".claude", `zak-lock-${SOURCE}.json`), "utf8"));
    return Object.keys(lock.files).find((key) => key.includes("/rules/")) || Object.keys(lock.files)[0];
  } finally { cleanup(probe); }
}

/** Write a second source's lock plus the file it owns. */
function seedOther(project, key, bytes) {
  const file = path.join(project, key);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
  const now = "2026-01-01T00:00:00.000Z";
  const lock = {
    lockVersion: 3, source: OTHER, target: "claude", scope: "repository", kitVersion: "1.0.0", kits: ["mine"],
    files: { [key]: { hash: hash(bytes), kit: "mine", installedAt: now, updatedAt: now } },
  };
  fs.mkdirSync(path.join(project, ".claude"), { recursive: true });
  const lockFile = path.join(project, ".claude", `zak-lock-${OTHER}.json`);
  fs.writeFileSync(lockFile, JSON.stringify(lock, null, 2));
  return { file, lockFile };
}

test("another source's owned path is a conflict that --force cannot override", () => {
  const key = ownedKey();
  const project = sandbox();
  try {
    const bytes = Buffer.from("owned by another source\n");
    const { file } = seedOther(project, key, bytes);
    for (const extra of [[], ["--force"]]) {
      const run = ship(project, ["--target", "claude", "--kit", "general", "--json", ...extra]);
      assert.equal(run.code, 1, run.out);
      assert.match(run.out, /owned-by-source/);
      assert.match(run.out, new RegExp(OTHER));
      assert.deepEqual(fs.readFileSync(file), bytes);
    }
    assert.equal(fs.existsSync(path.join(project, ".claude", `zak-lock-${SOURCE}.json`)), false);
  } finally { cleanup(project); }
});

test("--update --force on an installed source cannot take a path a sibling later owns", () => {
  const key = ownedKey();
  const project = sandbox();
  try {
    assert.equal(ship(project, ["--target", "claude", "--kit", "general"]).code, 0);
    const ours = path.join(project, ".claude", `zak-lock-${SOURCE}.json`);
    const before = fs.readFileSync(ours);
    const bytes = Buffer.from("sibling claims this\n");
    const { file } = seedOther(project, key, bytes);
    const run = ship(project, ["--target", "claude", "--update", "--force", "--json"]);
    assert.equal(run.code, 1, run.out);
    assert.match(run.out, /owned-by-source/);
    assert.deepEqual(fs.readFileSync(file), bytes);
    assert.deepEqual(fs.readFileSync(ours), before);
  } finally { cleanup(project); }
});

test("two sources coexist and uninstalling one leaves the other untouched", () => {
  const project = sandbox();
  try {
    const key = ".claude/rules/z-other-only.md";
    const bytes = Buffer.from("other source rule\n");
    const { file, lockFile } = seedOther(project, key, bytes);
    const lockBytes = fs.readFileSync(lockFile);
    const install = ship(project, ["--target", "claude", "--kit", "general"]);
    assert.equal(install.code, 0, install.out);
    const ours = path.join(project, ".claude", `zak-lock-${SOURCE}.json`);
    assert.ok(fs.existsSync(ours));
    assert.deepEqual(fs.readFileSync(file), bytes);
    assert.deepEqual(fs.readFileSync(lockFile), lockBytes);
    const removed = ship(project, ["--target", "claude", "--uninstall"]);
    assert.equal(removed.code, 0, removed.out);
    assert.equal(fs.existsSync(ours), false);
    assert.deepEqual(fs.readFileSync(file), bytes);
    assert.deepEqual(fs.readFileSync(lockFile), lockBytes);
  } finally { cleanup(project); }
});

test("an unreadable sibling lock blocks apply", () => {
  const project = sandbox();
  try {
    fs.mkdirSync(path.join(project, ".claude"), { recursive: true });
    fs.writeFileSync(path.join(project, ".claude", `zak-lock-${OTHER}.json`), "{not json");
    const run = ship(project, ["--target", "claude", "--kit", "general", "--force"]);
    assert.equal(run.code, 1, run.out);
    assert.match(run.out, /unreadable lock zak-lock-other-kit\.json/);
    assert.equal(fs.existsSync(path.join(project, ".claude", `zak-lock-${SOURCE}.json`)), false);
  } finally { cleanup(project); }
});
