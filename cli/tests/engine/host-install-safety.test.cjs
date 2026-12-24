const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
// Keep any Codex user-home lookup off the real home.
process.env.CODEX_HOME = fs.mkdtempSync(path.join(require("os").tmpdir(), "z-codex-home-"));
const {
  fixture,
  prepare,
  apply,
  put,
  cleanup,
  snapshot,
} = require("./helpers/host-sandbox.cjs");
const { readHostLock } = require("../../src/kit-engine/hosts/shared/host-install-lock");
for (const name of ["codex", "claude"]) {
  test(`${name}: identical unowned bytes require explicit adoption; lock stable`, () => {
    const f = fixture(name);
    try {
      const rel = Object.keys(f.files)[0];
      put(f, rel, f.files[rel].content);
      assert.equal(prepare(f).conflicts[0].reason, "unowned");
      apply(f, { force: true });
      const before = snapshot(f.root);
      apply(f);
      assert.deepEqual(snapshot(f.root), before);
      apply({ ...f, kitVersion: "2.0.0" });
      assert.deepEqual(snapshot(f.root), before);
    } finally {
      cleanup(f);
    }
  });
  test(`${name}: edited uninstall entries retain baseline unless removal is forced`, () => {
    const f = fixture(name);
    try {
      apply(f);
      const rel = Object.keys(f.files)[0];
      const initial = readHostLock(f.root, f.target).prior.files[rel];
      put(f, rel, "user edit");
      const p = apply(f, { uninstall: true });
      assert.equal(p.conflicts.length, 1);
      assert.deepEqual(
        readHostLock(f.root, f.target).prior.files[rel],
        initial,
      );
      assert.equal(
        fs.readFileSync(path.join(f.root, rel), "utf8"),
        "user edit",
      );
      const forced = apply(f, { uninstall: true, force: true });
      assert.equal(forced.conflicts.length, 0);
      assert.equal(fs.existsSync(path.join(f.root, rel)), false);
      assert.equal(readHostLock(f.root, f.target).prior, null);
    } finally {
      cleanup(f);
    }
  });
  for (const rel of [
    `.${name}`,
    name === "codex" ? ".agents" : ".claude/skills",
    `.${name}/zak-lock-z-agent-kit.json`,
    name === "codex" ? ".codex/hooks.json" : ".claude/skills/z-example/SKILL.md",
  ]) {
    test(`${name}: refuses symlink ${rel}`, () => {
      const f = fixture(name),
        outside = fixture();
      try {
        const dest = path.join(f.root, rel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.symlinkSync(outside.root, dest);
        assert.throws(() => prepare(f, { force: true }), /symlink/);
        assert.deepEqual(snapshot(outside.root), {});
      } finally {
        cleanup(f);
        cleanup(outside);
      }
    });
  }
}
test("a user-owned AGENTS.md symlink does not block a fresh Codex install and stays untouched", () => {
  const f = fixture(), outside = fixture();
  try {
    fs.symlinkSync(outside.root, path.join(f.root, "AGENTS.md"));
    apply(f, { force: true });
    assert.equal(fs.lstatSync(path.join(f.root, "AGENTS.md")).isSymbolicLink(), true);
    assert.deepEqual(snapshot(outside.root), {});
  } finally {
    cleanup(f);
    cleanup(outside);
  }
});
test("an AGENTS.md symlink blocks an update only while a record of old startup spans exists", () => {
  const f = fixture(), outside = fixture();
  try {
    apply(f);
    const lock = readHostLock(f.root, f.target).prior;
    const record = Object.values(lock.files)[0];
    put(f, f.target.lock, JSON.stringify({ ...lock, startup: { path: "AGENTS.md", hash: record.hash, installedAt: record.installedAt, updatedAt: record.updatedAt } }));
    fs.symlinkSync(outside.root, path.join(f.root, "AGENTS.md"));
    assert.throws(() => prepare(f, { force: true }), /symlink/);
  } finally {
    cleanup(f);
    cleanup(outside);
  }
});
test("crafted locks cannot claim arbitrary or cross-target resources", () => {
  const f = fixture();
  try {
    apply(f);
    const good = readHostLock(f.root, f.target).prior;
    for (const rel of [
      "AGENTS.md",
      "../outside",
      ".claude/skills/z-example/SKILL.md",
      ".codex/config.toml",
      ".codex/z-project.json",
      ".agents/skills/.system/SKILL.md",
      ".agents/skills/loose.md",
      ".agents/skills/z-example/../user",
    ]) {
      const bad = { ...good, files: { [rel]: Object.values(good.files)[0] } };
      put(f, f.target.lock, JSON.stringify(bad));
      assert.throws(() => prepare(f, { force: true }), /unsafe/);
    }
    for (const mutation of [
      { target: "claude" },
      { lockVersion: 99 },
      { files: [] },
      { files: { [Object.keys(good.files)[0]]: { hash: "bad" } } },
    ]) {
      put(f, f.target.lock, JSON.stringify({ ...good, ...mutation }));
      assert.throws(() => prepare(f), /invalid|unsupported/);
    }
  } finally {
    cleanup(f);
  }
});
