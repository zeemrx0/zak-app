const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { hookRels } = require("../../src/kit-engine/hosts/shared/codex-hook-assets");
const { entry, target, plan, apply, run, lockOf, exists, read, write, crashAt, files, project } = require("./helpers/codex-hook-plan.cjs");

const REL = hookRels(target("alpha"));
const GONE = [REL.script, REL.shared, REL.context, ".codex/zak-lock-alpha.json", ".codex/zak-lock-beta.json"];
const assertGone = (root, rels = GONE) => { for (const rel of rels) assert.equal(exists(root, rel), false, rel); };
/** The only file an uninstall leaves behind: the kit-created hooks.json without any handler of the kit. */
const assertOnlyResidue = (root, message) => {
  assert.deepEqual(files(root), [REL.hooksJson], message);
  assert.deepEqual(JSON.parse(read(root, REL.hooksJson)), { hooks: { SessionStart: [], SubagentStart: [] } }, message);
};

test("any source rewrites the shared hook files, and its peers hold no copy of them to refresh", (t) => {
  const root = project(t);
  run(root, "alpha"); run(root, "beta");
  const betaLock = fs.readFileSync(path.join(root, ".codex/zak-lock-beta.json"));
  const second = run(root, "alpha", {}, "v2");
  assert.deepEqual(second.operations.map((op) => op.rel).sort(), [REL.script, REL.shared].sort());
  assert.match(read(root, REL.shared), /shared v2$/);
  assert.ok(fs.readFileSync(path.join(root, ".codex/zak-lock-beta.json")).equals(betaLock), "the peer lock is not touched");
  for (const source of ["alpha", "beta"]) assert.deepEqual(plan(root, source, {}, "v2").operations, [], `${source} is in sync`);
  const first = run(root, "alpha", { uninstall: true });
  assert.deepEqual(first.conflicts, []);
  assert.ok(exists(root, REL.script) && exists(root, REL.hooksJson), "beta still needs the shared files");
  assert.equal(exists(root, REL.context), false, "the source's own context file goes with it");
  run(root, "beta", { uninstall: true });
  assertGone(root);
});

test("an update interrupted right after a shared file changed leaves nothing stranded on any uninstall order", (t) => {
  const root = project(t);
  run(root, "alpha"); run(root, "beta");
  assert.throws(() => apply(root, "alpha", plan(root, "alpha", {}, "v2"), { fault: crashAt("after", REL.script) }), /interrupted/);
  run(root, "beta", { uninstall: true });
  assert.ok(exists(root, REL.script), "alpha still lists the hook");
  run(root, "alpha", { uninstall: true });
  assertGone(root);
});

test("two uninstall plans prepared before either ran still remove the shared files and the registration", (t) => {
  const root = project(t);
  run(root, "alpha"); run(root, "beta");
  const first = plan(root, "alpha", { uninstall: true }), second = plan(root, "beta", { uninstall: true });
  assert.ok(first.kept && second.kept, "each plan alone keeps the shared files for its peer");
  apply(root, "alpha", first);
  assert.ok(exists(root, REL.script));
  apply(root, "beta", second);
  assertGone(root);
});

test("a plan prepared before another source installed leaves that source in sync", (t) => {
  const root = project(t);
  run(root, "alpha");
  const stale = plan(root, "alpha", {}, "v2");
  run(root, "beta");
  apply(root, "alpha", stale);
  assert.match(read(root, REL.shared), /shared v2$/);
  assert.deepEqual(plan(root, "beta", {}, "v2").operations, []);
});

test("a retry of an install interrupted at any step converges, and one uninstall then leaves no kit file but the hooks.json residue", (t) => {
  for (const [when, rel] of [["after", REL.script], ["after", REL.shared], ["after", REL.context], ["before", REL.hooksJson], ["after", REL.hooksJson]]) {
    const root = project(t);
    assert.throws(() => apply(root, "alpha", plan(root, "alpha"), { fault: crashAt(when, rel) }), /interrupted/);
    assert.equal(exists(root, ".codex/zak-lock-alpha.json"), false, "the lock is written last");
    const retry = run(root, "alpha");
    assert.deepEqual(retry.conflicts, [], `${when} ${rel}: signed hook files are recognized as the kit's`);
    assert.deepEqual(plan(root, "alpha").operations, []);
    run(root, "alpha", { uninstall: true });
    assertOnlyResidue(root, `${when} ${rel}`);
  }
});

test("an update interrupted between the script and the registration is finished by the next install or uninstall", (t) => {
  for (const finish of [{}, { uninstall: true }]) {
    const root = project(t);
    run(root, "alpha");
    assert.throws(() => apply(root, "alpha", plan(root, "alpha", {}, "v2"), { fault: crashAt("after", REL.shared) }), /interrupted/);
    run(root, "alpha", finish, "v2");
    if (finish.uninstall) assertOnlyResidue(root);
    else assert.deepEqual(plan(root, "alpha", {}, "v2").operations, []);
  }
});

test("a user file at the source's context path blocks the install until it is adopted with --force", (t) => {
  const root = project(t);
  write(root, REL.context, "mine");
  const blocked = plan(root, "alpha");
  assert.deepEqual(blocked.conflicts.map((c) => [c.rel, c.reason]), [[REL.context, "unowned"]]);
  run(root, "alpha", { force: true });
  assert.match(read(root, REL.context), /context alpha$/);
});

test("install writes ordinary files, then hook files, then the registration; uninstall unregisters first", (t) => {
  const root = project(t);
  const skill = `${target("alpha").skills}/z-probe/SKILL.md`;
  const first = plan(root, "alpha", {}, "v1", { files: { [skill]: entry("skill") } });
  assert.deepEqual(first.operations.map((op) => op.rel), [skill, REL.script, REL.shared, REL.context, REL.hooksJson]);
  apply(root, "alpha", first);
  assert.deepEqual(lockOf(root, "alpha").hooks, { path: REL.hooksJson, context: true }, "the lock only tells peers this source is live");
  const gone = plan(root, "alpha", { uninstall: true });
  assert.deepEqual(gone.operations.map((op) => op.rel), [REL.hooksJson, REL.script, REL.shared, REL.context, skill]);
});
