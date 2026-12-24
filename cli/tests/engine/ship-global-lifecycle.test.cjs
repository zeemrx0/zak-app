const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { globalTarget } = require("../../src/kit-engine/global/global-targets");
const { hostTarget } = require("../../src/kit-engine/hosts/shared/host-targets");
const { destination, preflight } = require("../../src/kit-engine/hosts/shared/host-install-safety");
const { readHostLock } = require("../../src/kit-engine/hosts/shared/host-install-lock");
const { planHost } = require("../../src/kit-engine/hosts/shared/host-install-plan");
const { applyHost } = require("../../src/kit-engine/hosts/shared/host-install-apply");
const { hashBytes } = require("../../src/kit-engine/core/install-lock");
const { SIGNATURES } = require("../../src/kit-engine/hosts/shared/codex-hook-assets");
function entry(text) { const content = Buffer.from(text); return { content, hash: hashBytes(content) }; }
function plan(root, target, files, hooks, args = {}) {
  const { raw, prior } = readHostLock(root, target);
  return { prior, raw, ...planHost({ root, target, files, hooks, prior, raw, kits: [], kitVersion: "1.0.0", args }) };
}
function apply(root, target, p) {
  if (p.operations.length || !(p.raw && p.lockBytes && p.raw.equals(p.lockBytes))) applyHost(root, target, p);
}
test("global lifecycle maps logical keys, uses user lock scope, and removes the generated hook files with the last uninstall", () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "z-global-life-")));
  const home = path.join(tmp, "home"); fs.mkdirSync(home);
  try {
    for (const name of ["codex", "claude"]) {
      const target = globalTarget(name, { HOME: home, CODEX_HOME: path.join(home, ".codex") });
      const context = `z-hooks/context/${target.source}.md`;
      const files = name === "claude" ? { "rules/z-probe.md": entry("personal rule\n") }
        : { "skills/z-probe/SKILL.md": entry("skill\n"), [context]: entry(SIGNATURES.context + "native guidance\n") };
      const hooks = name !== "claude";
      const first = plan(target.rootDir, target, files, hooks);
      assert.ok(first.operations.length > 0); apply(target.rootDir, target, first);
      const lockPath = destination(target.rootDir, target, target.lock, true);
      const manifest = JSON.parse(fs.readFileSync(lockPath, "utf8"));
      assert.equal(manifest.scope, "user"); assert.equal(manifest.target, name);
      for (const key of Object.keys(manifest.files)) assert.ok(fs.existsSync(destination(target.rootDir, target, key)));
      assert.equal(plan(target.rootDir, target, files, hooks).operations.length, 0);
      if (hooks) {
        assert.equal(manifest.hooks.path, "hooks.json");
        assert.ok(fs.existsSync(path.join(target.rootDir, "hooks.json")));
        assert.equal(manifest.hooks.context, true);
        assert.equal(manifest.files[context], undefined, "generated hook files are not tracked per file");
        const file = destination(target.rootDir, target, context);
        fs.writeFileSync(file, SIGNATURES.context + "user-edited guidance");
        const removal = plan(target.rootDir, target, {}, false, { uninstall: true });
        assert.deepEqual(removal.conflicts, []);
        apply(target.rootDir, target, removal);
        assert.equal(fs.existsSync(lockPath), false);
        assert.equal(fs.existsSync(file), false);
        assert.deepEqual(JSON.parse(fs.readFileSync(path.join(target.rootDir, "hooks.json"), "utf8")), { hooks: { SessionStart: [], SubagentStart: [] } },
          "the kit-created hooks.json stays without handlers");
      }
      assert.throws(() => destination(target.rootDir, target, "private/secret.txt"), /unsafe/);
      assert.throws(() => destination(target.rootDir, target, target.marker), /unsafe/);
    }
    const project = path.join(tmp, "project"); fs.mkdirSync(project);
    const local = hostTarget("codex"), global = globalTarget("codex", { HOME: home, CODEX_HOME: path.join(home, ".codex") });
    assert.notEqual(destination(project, local, local.lock, true), destination(global.rootDir, global, global.lock, true));
    const linkHome = path.join(tmp, "link-home"); fs.mkdirSync(linkHome);
    const unsafe = globalTarget("claude", { HOME: linkHome }); fs.mkdirSync(unsafe.rootDir, { recursive: true });
    fs.symlinkSync(path.join(tmp, "project"), unsafe.skillsRoot);
    assert.throws(() => preflight(unsafe.rootDir, unsafe, ["skills/z-probe/SKILL.md"]), /symlink/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
test("a global Codex AGENTS.override.md neither blocks the install nor changes", () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "z-global-override-")));
  try {
    const target = globalTarget("codex", { HOME: home });
    fs.mkdirSync(target.rootDir, { recursive: true });
    const override = path.join(target.rootDir, "AGENTS.override.md");
    fs.writeFileSync(override, "private override\n");
    const result = plan(target.rootDir, target, {}, true, { force: true });
    assert.deepEqual(result.issues, []);
    apply(target.rootDir, target, result);
    assert.equal(fs.readFileSync(override, "utf8"), "private override\n");
    assert.equal(fs.existsSync(path.join(target.rootDir, "AGENTS.md")), false);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
test("global locks cannot claim whole startup files as ordinary entries", () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "z-global-lock-")));
  try {
    const target = globalTarget("codex", { HOME: home });
    fs.mkdirSync(target.rootDir, { recursive: true });
    const lockFile = destination(target.rootDir, target, target.lock, true);
    const forged = { lockVersion: 3, source: target.source, target: "codex", scope: "user", kitVersion: "1", kits: [], files: { "AGENTS.md": { hash: `sha256:${"a".repeat(64)}`, installedAt: "now", updatedAt: "now" } } };
    fs.writeFileSync(lockFile, JSON.stringify(forged));
    const before = fs.readFileSync(lockFile);
    assert.throws(() => readHostLock(target.rootDir, target), /unsafe host lock path/);
    assert.deepEqual(fs.readFileSync(lockFile), before);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
