const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { computePayload } = require("../../src/kit-engine/core/install-payload");
const { projectHostPayload } = require("../../src/kit-engine/hosts/shared/host-install-payload");
const { planHost } = require("../../src/kit-engine/hosts/shared/host-install-plan");
const { readHostLock } = require("../../src/kit-engine/hosts/shared/host-install-lock");
const { hookRels, SIGNATURES } = require("../../src/kit-engine/hosts/shared/codex-hook-assets");
const { target, plan, apply, run, lockOf, exists, read, write, crashAt, files, project } = require("./helpers/codex-hook-plan.cjs");

const REL = hookRels(target("alpha"));
const SHARED_PATHS = [REL.script, REL.shared, REL.context];

const RESIDUE = { hooks: { SessionStart: [], SubagentStart: [] } };
const registered = (root) => JSON.parse(read(root, REL.hooksJson));

test("a hooks.json the user creates after an install was interrupted before registration survives as valid JSON without kit handlers", (t) => {
  const root = project(t);
  assert.throws(() => apply(root, "alpha", plan(root, "alpha"), { fault: crashAt("before", REL.hooksJson) }), /interrupted/);
  assert.equal(exists(root, REL.hooksJson), false);
  write(root, REL.hooksJson, "{  }\n");
  run(root, "beta");
  assert.ok(exists(root, REL.hooksJson));
  run(root, "beta", { uninstall: true });
  run(root, "alpha", { uninstall: true });
  assert.deepEqual(registered(root), RESIDUE);
  assert.equal(exists(root, REL.script), false);
  assert.equal(exists(root, REL.shared), false);
});

test("a user-authored file at a shared hook path blocks a plain install without a write", (t) => {
  for (const rel of SHARED_PATHS) {
    const root = project(t);
    write(root, rel, "# mine\n");
    const blocked = plan(root, "alpha");
    assert.deepEqual(blocked.conflicts.map((c) => [c.rel, c.reason]), [[rel, "unowned"]], rel);
    assert.equal(read(root, rel), "# mine\n");
    assert.equal(exists(root, ".codex/zak-lock-alpha.json"), false);
  }
});

test("--force replaces an unsigned file at a shared hook path and a signed copy needs no force", (t) => {
  const root = project(t);
  for (const rel of SHARED_PATHS) write(root, rel, "# mine\n");
  run(root, "alpha", { force: true });
  for (const rel of SHARED_PATHS) assert.ok(read(root, rel).startsWith(rel.endsWith(".cjs") ? SIGNATURES.script : SIGNATURES.context), rel);
  write(root, REL.shared, SIGNATURES.context + "stale shared copy\n");
  assert.deepEqual(plan(root, "alpha").conflicts, []);
});

test("an uninstall from a lock that records no hook leaves user files at the shared paths and names them", (t) => {
  const root = project(t);
  run(root, "alpha", {}, "v1", { hooks: false });
  for (const rel of [REL.script, REL.shared, REL.context]) write(root, rel, "# mine\n");
  assert.equal(lockOf(root, "alpha").hooks, undefined);
  const gone = plan(root, "alpha", { uninstall: true });
  apply(root, "alpha", gone);
  for (const rel of SHARED_PATHS) {
    assert.equal(read(root, rel), "# mine\n");
    assert.ok(gone.warnings.some((warning) => warning.startsWith(rel)), rel);
  }
});

test("an uninstall removes nothing at a shared path that lost its signature, and warns", (t) => {
  const root = project(t);
  run(root, "alpha");
  for (const rel of SHARED_PATHS) write(root, rel, "# mine now\n");
  const gone = plan(root, "alpha", { uninstall: true });
  apply(root, "alpha", gone);
  for (const rel of SHARED_PATHS) assert.equal(read(root, rel), "# mine now\n");
  assert.equal(gone.warnings.length, 3);
  assert.deepEqual(registered(root), RESIDUE, "the registration is still removed and the file stays");
});

test("an interrupted fresh install after registration reports conflicts on a plain retry, converges with --force and uninstalls to nothing", (t) => {
  const root = project(t);
  const built = projectHostPayload(computePayload(path.join(__dirname, "fixtures/kits"), ["general"]), "codex");
  const planFor = (args = {}) => { const state = readHostLock(root, built.target); return planHost({ root, target: built.target, ...built, ...state, kits: ["general"], kitVersion: "", args }); };
  assert.throws(() => apply(root, "z-agent-kit", planFor(), { fault: crashAt("after", ".codex/hooks.json") }), /interrupted/);
  assert.equal(exists(root, ".codex/zak-lock-z-agent-kit.json"), false);
  const plain = planFor();
  assert.ok(plain.conflicts.length > 0 && plain.conflicts.every((c) => c.reason === "unowned"), "ordinary files are reported, as before");
  assert.ok(!plain.conflicts.some((c) => c.rel.startsWith(".codex/z-hooks/")), "signed hook files are the kit's own");
  const forced = planFor({ force: true });
  apply(root, "z-agent-kit", forced);
  assert.deepEqual(planFor().operations, []);
  apply(root, "z-agent-kit", planFor({ uninstall: true }));
  assert.deepEqual(files(root), [".codex/hooks.json"], "only the kit-free hooks.json remains");
  assert.deepEqual(registered(root), RESIDUE);
});

test("a pre-existing hooks.json with empty containers is never deleted or pruned by install plus uninstall", (t) => {
  for (const text of ["{\n}\n", '{"hooks":{}}', '{"hooks":{"SessionStart":[],"Stop":[]}}', '{"hooks":{"SessionStart":[   ],"SubagentStart":[\n]}}']) {
    const root = project(t);
    write(root, REL.hooksJson, text);
    run(root, "alpha");
    assert.equal(registered(root).hooks.SessionStart.length, 1, text);
    run(root, "alpha", { uninstall: true });
    assert.ok(exists(root, REL.hooksJson), `${text}: the file stays`);
    const left = registered(root), before = JSON.parse(text);
    assert.deepEqual(left, { ...before, hooks: { SessionStart: [], SubagentStart: [], ...before.hooks } }, text);
    assert.deepEqual(files(root), [REL.hooksJson]);
  }
});

test("a matcher the user added to the kit's group keeps the group after uninstall, and a reinstall leaves one handler per event", (t) => {
  const root = project(t);
  run(root, "alpha");
  const edited = registered(root);
  edited.hooks.SessionStart[0].matcher = "startup";
  write(root, REL.hooksJson, JSON.stringify(edited, null, 2));
  run(root, "alpha", { uninstall: true });
  assert.deepEqual(registered(root).hooks, { SessionStart: [{ hooks: [], matcher: "startup" }], SubagentStart: [] });
  run(root, "alpha");
  const again = registered(root).hooks;
  for (const event of ["SessionStart", "SubagentStart"]) assert.equal(again[event].flatMap((group) => group.hooks).length, 1, event);
});
