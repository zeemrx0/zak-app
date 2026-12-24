/**
 * Retired-resource pruning and unreadable-file safety through the real CLI,
 * for both native hosts: unchanged retired files are pruned, edited ones block
 * the update untouched until --force, and a read failure never discards the lock.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { sandbox, ship, placed, sha, cleanup } = require("./helpers/ship-sandbox.cjs");

const HOSTS = ["claude", "codex"];
const lockFile = (t, host) => path.join(t, `.${host}`, "zak-lock-z-agent-kit.json");
const readLock = (t, host) => JSON.parse(fs.readFileSync(lockFile(t, host), "utf8"));
const at = (t, host, rel) => path.join(t, placed(host, rel));
const KITS = ["--kit", "general,unity"];
const run = (t, host, args = []) => ship(t, ["--target", host, ...args]);
const stamp = (bytes) => {
  const now = new Date().toISOString();
  return { hash: sha(bytes), installedAt: now, updatedAt: now };
};

// Record `rel` as previously installed with `baseline` bytes; the disk holds `onDisk`.
function seedRetired(t, host, lock, rel, baseline, onDisk = baseline) {
  const file = at(t, host, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, onDisk);
  lock.files[placed(host, rel)] = stamp(baseline);
}
const save = (t, host, lock) => fs.writeFileSync(lockFile(t, host), JSON.stringify(lock, null, 2) + "\n");

const RETIRED_GUIDE = /(?:z-unity-mcp-(?:guard|policy)\.md|z-unity-(?:animator|prefab|scene)\/)/;
const CLEAN_GUIDES = ["rules/z-unity-mcp-policy.md", "skills/z-unity-animator/SKILL.md",
  "skills/z-unity-prefab/SKILL.md", "skills/z-unity-scene/SKILL.md",
  "skills/z-unity-scene/examples/nested-prefab-apply.md"];
const EDITED_GUIDES = ["rules/z-unity-mcp-guard.md", "skills/z-unity-prefab/examples/asset-mode-edit.md"];
const retiredKeys = (lock) => Object.keys(lock.files).filter((key) => RETIRED_GUIDE.test(key));

for (const host of HOSTS) {
  test(`${host}: retired Editor guides prune when unchanged`, () => {
    const t = sandbox();
    try {
      assert.equal(run(t, host, KITS).code, 0);
      const lock = readLock(t, host);
      assert.deepEqual(retiredKeys(lock), []);
      for (const rel of CLEAN_GUIDES) assert.ok(!fs.existsSync(at(t, host, rel)), `shipped: ${rel}`);
      for (const rel of CLEAN_GUIDES) seedRetired(t, host, lock, rel, Buffer.from("# retired guide\n"));
      save(t, host, lock);
      const updated = run(t, host, ["--update"]);
      assert.equal(updated.code, 0, updated.out);
      for (const rel of CLEAN_GUIDES) assert.ok(!fs.existsSync(at(t, host, rel)), `not pruned: ${rel}`);
      assert.deepEqual(retiredKeys(readLock(t, host)), []);
      assert.equal(run(t, host, ["--check"]).code, 0);
    } finally { cleanup(t); }
  });

  test(`${host}: edited retired Editor guides block the update until forced`, () => {
    const t = sandbox();
    const baseline = Buffer.from("# retired guide\n");
    const editedBytes = Buffer.concat([baseline, Buffer.from("USER EDIT\n")]);
    try {
      assert.equal(run(t, host, KITS).code, 0);
      const lock = readLock(t, host);
      for (const rel of CLEAN_GUIDES) seedRetired(t, host, lock, rel, baseline);
      for (const rel of EDITED_GUIDES) seedRetired(t, host, lock, rel, baseline, editedBytes);
      save(t, host, lock);
      const before = fs.readFileSync(lockFile(t, host));
      for (let cycle = 0; cycle < 2; cycle++) {
        const blocked = run(t, host, ["--update"]);
        assert.equal(blocked.code, 1, blocked.out);
        assert.match(blocked.out, /blocked; no files changed/);
        assert.deepEqual(fs.readFileSync(lockFile(t, host)), before, "blocked update keeps the lock");
        for (const rel of EDITED_GUIDES) assert.deepEqual(fs.readFileSync(at(t, host, rel)), editedBytes);
        for (const rel of CLEAN_GUIDES) assert.ok(fs.existsSync(at(t, host, rel)), `blocked update pruned ${rel}`);
        assert.equal(run(t, host, ["--check"]).code, 2, "preserved conflicts remain visible");
      }
      const forced = run(t, host, ["--update", "--force"]);
      assert.equal(forced.code, 1, "force never deletes edited departed files");
      for (const rel of EDITED_GUIDES) assert.deepEqual(fs.readFileSync(at(t, host, rel)), editedBytes);
      for (const rel of EDITED_GUIDES) fs.unlinkSync(at(t, host, rel));
      const resolved = run(t, host, ["--update"]);
      assert.equal(resolved.code, 0, resolved.out);
      for (const rel of [...CLEAN_GUIDES, ...EDITED_GUIDES]) assert.ok(!fs.existsSync(at(t, host, rel)), rel);
      assert.deepEqual(retiredKeys(readLock(t, host)), []);
      assert.equal(run(t, host, ["--check"]).code, 0);
    } finally { cleanup(t); }
  });

  for (const edited of [false, true]) {
    test(`${host}: excluded Luna skills ${edited ? "keep edits and block the update" : "prune when bytes match"}`, () => {
      const t = sandbox();
      try {
        assert.equal(run(t, host, ["--kit", "luna"]).code, 0);
        const reviewRel = "skills/z-luna-code-review/SKILL.md";
        const lock = readLock(t, host);
        if (edited) fs.appendFileSync(at(t, host, reviewRel), "\nUSER EDIT\n");
        const retiredRel = "skills/z-unity-code-review-luna/SKILL.md";
        seedRetired(t, host, lock, retiredRel, Buffer.from("# pre-rename install\n"));
        save(t, host, lock);
        const before = fs.readFileSync(lockFile(t, host));
        const updated = run(t, host, ["--update", ...KITS]);
        if (edited) {
          assert.equal(updated.code, 1, updated.out);
          assert.deepEqual(fs.readFileSync(lockFile(t, host)), before);
          assert.match(fs.readFileSync(at(t, host, reviewRel), "utf8"), /USER EDIT/);
          assert.ok(fs.existsSync(at(t, host, retiredRel)), "blocked update pruned the retired-name skill");
          return;
        }
        assert.equal(updated.code, 0, updated.out);
        assert.ok(!fs.existsSync(at(t, host, "skills/z-luna-build-check/SKILL.md")), "clean luna skill pruned");
        assert.ok(!fs.existsSync(at(t, host, "skills/z-luna-build-check/scripts/luna-build-settings.cjs")), "nested script pruned");
        assert.ok(!fs.existsSync(at(t, host, reviewRel)), "unmodified luna skill pruned");
        assert.ok(!fs.existsSync(at(t, host, retiredRel)), "retired-name skill pruned");
        assert.deepEqual(readLock(t, host).kits, ["general", "unity"]);
      } finally { cleanup(t); }
    });
  }

  for (const edited of [false, true]) {
    test(`${host}: retired z-unity-engine-rules.md ${edited ? "is kept as a conflict" : "prunes"} while the renamed rule installs`, () => {
      const t = sandbox();
      try {
        assert.equal(run(t, host, KITS).code, 0);
        const retiredRel = "rules/z-unity-engine-rules.md", coreRel = "rules/z-unity-core.md";
        const baseline = Buffer.from("# Unity Rules (sticky)\nlegacy body\n");
        const onDisk = edited ? Buffer.concat([baseline, Buffer.from("USER EDIT\n")]) : baseline;
        const lock = readLock(t, host);
        seedRetired(t, host, lock, retiredRel, baseline, onDisk);
        fs.unlinkSync(at(t, host, coreRel));
        delete lock.files[placed(host, coreRel)];
        save(t, host, lock);
        const before = fs.readFileSync(lockFile(t, host));
        const updated = run(t, host, ["--update"]);
        if (edited) {
          assert.equal(updated.code, 1, updated.out);
          assert.deepEqual(fs.readFileSync(at(t, host, retiredRel)), onDisk, "edited retired file kept");
          assert.deepEqual(fs.readFileSync(lockFile(t, host)), before);
          assert.ok(!fs.existsSync(at(t, host, coreRel)), "blocked update installed nothing");
          return;
        }
        assert.equal(updated.code, 0, updated.out);
        assert.ok(!fs.existsSync(at(t, host, retiredRel)), "retired rule pruned");
        assert.ok(fs.existsSync(at(t, host, coreRel)), "renamed rule installed");
        const after = readLock(t, host);
        assert.ok(!after.files[placed(host, retiredRel)]);
        assert.ok(after.files[placed(host, coreRel)]);
        assert.equal(run(t, host, ["--check"]).code, 0);
      } finally { cleanup(t); }
    });
  }

  test(`${host}: an unreadable managed file fails uninstall without discarding the lock`, (c) => {
    if (process.platform === "win32" || process.getuid?.() === 0) return c.skip("file modes are not enforced");
    const t = sandbox();
    try {
      assert.equal(run(t, host, KITS).code, 0);
      const rel = "skills/z-ste/SKILL.md", file = at(t, host, rel);
      const lockBytes = fs.readFileSync(lockFile(t, host));
      fs.chmodSync(file, 0o000);
      try {
        for (const flags of [["--uninstall"], ["--uninstall", "--force"], ["--uninstall", "--dry-run"]]) {
          const result = run(t, host, flags);
          assert.notEqual(result.code, 0, result.out);
          assert.match(result.out, /EACCES|permission denied/i);
          assert.deepEqual(fs.readFileSync(lockFile(t, host)), lockBytes, "lock survives a read failure");
        }
      } finally { fs.chmodSync(file, 0o644); }
      assert.ok(fs.existsSync(file));
      assert.equal(run(t, host, ["--uninstall"]).code, 0);
    } finally { cleanup(t); }
  });
}
