const test = require("node:test");
const assert = require("node:assert/strict");
const { fixture, apply, put, cleanup } = require("./helpers/host-sandbox.cjs");
const { readHostLock } = require("../../src/kit-engine/hosts/shared/host-install-lock");
test("host manifests reject invalid hooks, legacy startup and scalar entry shapes even with force", () => {
  const f = fixture();
  try {
    apply(f);
    const good = readHostLock(f.root, f.target).prior;
    assert.deepEqual(good.hooks, { path: ".codex/hooks.json" });
    for (const hooks of [
      null,
      [],
      ".codex/hooks.json",
      { ...good.hooks, context: "yes" },
      { ...good.hooks, path: "AGENTS.md" },
    ]) {
      put(f, f.target.lock, JSON.stringify({ ...good, hooks }));
      assert.throws(() => readHostLock(f.root, f.target), /invalid/);
    }
    const stamp = { hash: `sha256:${"a".repeat(64)}`, installedAt: "t", updatedAt: "t" };
    for (const key of ["startup", "shared"]) {
      put(f, f.target.lock, JSON.stringify({ ...good, [key]: { path: "AGENTS.md", ...stamp } }));
      assert.equal(readHostLock(f.root, f.target).prior[key].path, "AGENTS.md");
      for (const legacy of [null, [], "AGENTS.md", { path: "other.md", ...stamp }, { path: "AGENTS.md", ...stamp, hash: [stamp.hash] }]) {
        put(f, f.target.lock, JSON.stringify({ ...good, [key]: legacy }));
        assert.throws(() => readHostLock(f.root, f.target), /invalid/);
      }
    }
    const rel = Object.keys(good.files)[0],
      entry = good.files[rel];
    for (const invalid of [
      null,
      [],
      { ...entry, hash: [entry.hash] },
      { ...entry, kit: "Unknown Kit" },
    ]) {
      put(
        f,
        f.target.lock,
        JSON.stringify({ ...good, files: { [rel]: invalid } }),
      );
      assert.throws(() => readHostLock(f.root, f.target), /invalid/);
    }
  } finally {
    cleanup(f);
  }
});
test("host manifests accept a valid follows field and reject its own target or unknown hosts", () => {
  const f = fixture();
  try {
    apply(f);
    const good = readHostLock(f.root, f.target).prior;
    put(f, f.target.lock, JSON.stringify({ ...good, follows: "claude" }));
    assert.equal(readHostLock(f.root, f.target).prior.follows, "claude");
    for (const follows of ["codex", "pi", "", null, ["claude"]]) {
      put(f, f.target.lock, JSON.stringify({ ...good, follows }));
      assert.throws(() => readHostLock(f.root, f.target), /invalid host lock follows/);
    }
  } finally {
    cleanup(f);
  }
});
