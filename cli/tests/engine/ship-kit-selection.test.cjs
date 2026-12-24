const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { parseArgs, resolveKits, requireKits } = require("../../src/kit-engine/cli/ship-kit-cli");
const { computePayload } = require("../../src/kit-engine/core/install-payload");
const KIT = path.join(__dirname, "fixtures/kits");

function markedProject(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "z-kit-choice-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "ProjectSettings"));
  fs.writeFileSync(path.join(root, "ProjectSettings/ProjectVersion.txt"), "Unity\n");
  fs.mkdirSync(path.join(root, "Assets/Supercent"), { recursive: true });
  fs.writeFileSync(path.join(root, "luna.json"), "{}");
  return root;
}

function selected(ids) {
  return resolveKits(KIT, { ...parseArgs(["--target", "claude"]), target: "claude", selectedKits: ids });
}

test("project markers select nothing and no kit is a default", t => {
  markedProject(t);
  for (const argv of [[], ["--target", "claude"], ["--global"]])
    assert.deepEqual(resolveKits(KIT, parseArgs(argv)), [], argv.join(" "));
  assert.throws(() => requireKits(KIT, []), /no kits selected; pass --kit <ids> \(available: delegation, game-dev, general, luna, supercent, unity\)/);
  assert.deepEqual(requireKits(KIT, ["general"]), ["general"]);
});

test("exact selections stay independent and exclude every other kit", () => {
  const exact = selected(["general"]);
  const payload = computePayload(KIT, exact);
  assert.deepEqual(exact, ["general"]);
  assert.equal(payload["rules/z-unity-core.md"], undefined);
  assert.equal(payload["rules/z-supercent.md"], undefined);
  assert.ok(payload["rules/z-decision-and-delegation.md"]);
  const luna = computePayload(KIT, selected(["luna"]));
  assert.equal(luna["rules/z-unity-core.md"], undefined);
  assert.ok(luna["rules/z-luna.md"]);
  assert.throws(() => selected(["foreign"]), /unknown kit foreign/);
});

test("--kit adds and --no-kit subtracts without implying another kit", () => {
  assert.deepEqual(resolveKits(KIT, parseArgs(["--kit", "luna", "--no-kit", "unity"])), ["luna"]);
  assert.deepEqual(resolveKits(KIT, parseArgs(["--kit", "unity,general", "--no-kit", "general"])), ["unity"]);
  assert.deepEqual(resolveKits(KIT, { ...parseArgs(["--kit", "unity"]), selectedKits: ["general"] }), ["general", "unity"]);
  assert.deepEqual(resolveKits(KIT, parseArgs(["--no-kit", "unity"])), []);
});
