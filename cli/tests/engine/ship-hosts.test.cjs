const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { projectCliEnv } = require("./helpers/project-cli-env.cjs");
const {
  fixture,
  put,
  snapshot,
  cleanup,
} = require("./helpers/host-sandbox.cjs");
const { readHostLock } = require("../../src/kit-engine/hosts/shared/host-install-lock");
const { hashBytes } = require("../../src/kit-engine/core/install-lock");
const SHIP = path.resolve(__dirname, "helpers/ship-kit.cjs");
// The CLI has no default kit: install `general` unless the test picks kits or a lock already records them.
function run(f, args = []) {
  const isolated = projectCliEnv();
  const locked = fs.existsSync(path.join(f.root, f.target.lock));
  const own = args.some((arg) => ["--kit", "--uninstall"].includes(arg));
  try {
    const r = spawnSync(
      process.execPath,
      [SHIP, f.root, "--target", f.target.name, ...args, ...(locked || own ? [] : ["--kit", "general"])],
      { encoding: "utf8", cwd: require("os").tmpdir(), env: isolated.env },
    );
    return { code: r.status, out: r.stdout, error: r.stderr };
  } finally {
    isolated.cleanup();
  }
}
/** What an uninstall leaves of a kit-created hooks.json: the file stays, with empty kit-free event arrays. Returns the snapshot without it. */
const withoutResidue = (snap, rel = ".codex/hooks.json") => {
  const { [rel]: residue, ...rest } = snap;
  assert.deepEqual(JSON.parse(Buffer.from(residue, "base64")), { hooks: { SessionStart: [], SubagentStart: [] } });
  return rest;
};

for (const name of ["codex", "claude"]) {
  test(`${name}: full CLI lifecycle and mapped lock hashes`, () => {
    const f = fixture(name);
    try {
      put(f, "AGENTS.md", "user instructions");
      put(f, ".mcp.json", '{"user":true}');
      const initial = snapshot(f.root);
      const checked = run(f, ["--check", "--json"]);
      assert.equal(checked.code, 2);
      assert.equal(JSON.parse(checked.out).wroteLock, false);
      assert.equal(JSON.parse(checked.out).lockChange, true);
      assert.equal(run(f, ["--dry-run"]).code, 0);
      assert.deepEqual(snapshot(f.root), initial);
      const installed = run(f, ["--json"]);
      assert.equal(installed.code, 0, installed.error);
      assert.equal(JSON.parse(installed.out).target, name);
      const first = snapshot(f.root);
      for (const flags of [
        [],
        ["--update"],
        ["--check"],
        ["--dry-run"],
        ["--uninstall", "--dry-run"],
      ]) {
        assert.equal(run(f, flags).code, 0);
        assert.deepEqual(snapshot(f.root), first);
      }
      const { prior } = readHostLock(f.root, f.target);
      for (const [rel, meta] of Object.entries(prior.files))
        assert.equal(
          hashBytes(fs.readFileSync(path.join(f.root, rel))),
          meta.hash,
        );
      if (name === "codex") {
        assert.equal(prior.hooks.path, ".codex/hooks.json");
        assert.equal(JSON.parse(fs.readFileSync(path.join(f.root, ".codex/hooks.json"), "utf8")).hooks.SessionStart.length, 1);
        assert.equal(fs.readFileSync(path.join(f.root, "AGENTS.md"), "utf8"), "user instructions");
      } else assert.equal(prior.hooks, undefined);
      const rel = `${f.target.skills}/z-codebase-memory/SKILL.md`;
      fs.unlinkSync(path.join(f.root, rel));
      assert.equal(run(f, ["--check"]).code, 2);
      assert.equal(run(f, ["--update"]).code, 0);
      fs.appendFileSync(path.join(f.root, rel), "\nuser edit");
      const edited = snapshot(f.root);
      assert.equal(run(f, ["--update"]).code, 1);
      assert.deepEqual(snapshot(f.root), edited);
      assert.equal(run(f, ["--update", "--force"]).code, 0);
      assert.equal(run(f, ["--uninstall"]).code, 0);
      assert.deepEqual(name === "codex" ? withoutResidue(snapshot(f.root)) : snapshot(f.root), initial);
    } finally {
      cleanup(f);
    }
  });
  test(`${name}: markers never select a kit and exclusions prune`, () => {
    const f = fixture(name);
    try {
      put(
        f,
        "Packages/manifest.json",
        '{"dependencies":{"com.luna.playworks":"1"}}',
      );
      put(f, name === "codex" ? ".claude/z-project.json" : ".codex/z-project.json", '{"lunaPlayable":true}');
      put(f, f.target.marker, '{"lunaPlayable":true}');
      assert.equal(run(f).code, 0);
      assert.deepEqual(readHostLock(f.root, f.target).prior.kits, ["general"]);
      assert.equal(run(f, ["--update", "--kit", "general,luna,supercent"]).code, 0);
      assert.deepEqual(readHostLock(f.root, f.target).prior.kits, [
        "general",
        "luna",
        "supercent",
      ]);
      assert.equal(run(f, ["--update", "--no-kit", "luna,supercent"]).code, 0);
      assert.deepEqual(readHostLock(f.root, f.target).prior.kits, ["general"]);
      assert.equal(
        fs.existsSync(
          path.join(f.root, f.target.skills, "z-luna-code-review/SKILL.md"),
        ),
        false,
      );
      assert.equal(run(f, ["--uninstall"]).code, 0);
      assert.equal(
        fs.readFileSync(path.join(f.root, f.target.marker), "utf8"),
        '{"lunaPlayable":true}',
      );
    } finally {
      cleanup(f);
    }
  });
  test(`${name}: incomplete uninstall is exit 2 and can be resumed`, () => {
    const f = fixture(name);
    try {
      assert.equal(run(f).code, 0);
      const rel = `${f.target.skills}/z-codebase-memory/SKILL.md`;
      const original = fs.readFileSync(path.join(f.root, rel));
      put(f, rel, "user-owned edit");
      const removed = run(f, ["--uninstall", "--json"]);
      assert.equal(removed.code, 2);
      assert.equal(JSON.parse(removed.out).conflicts[0].rel, rel);
      assert.ok(readHostLock(f.root, f.target).prior.files[rel]);
      put(f, rel, original);
      assert.equal(run(f, ["--uninstall"]).code, 0);
      assert.equal(readHostLock(f.root, f.target).prior, null);
    } finally {
      cleanup(f);
    }
  });
}
test("Codex AGENTS.override.md never blocks or changes with the hook delivery", () => {
  const f = fixture();
  try {
    assert.equal(run(f).code, 0);
    put(f, "AGENTS.override.md", "override");
    const before = snapshot(f.root);
    assert.equal(run(f, ["--update"]).code, 0);
    assert.equal(run(f, ["--check"]).code, 0);
    assert.deepEqual(snapshot(f.root), before);
    assert.equal(run(f, ["--uninstall"]).code, 0);
    assert.equal(
      fs.readFileSync(path.join(f.root, "AGENTS.override.md"), "utf8"),
      "override",
    );
  } finally {
    cleanup(f);
  }
});
