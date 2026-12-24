const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { globalTarget } = require("../../src/kit-engine/global/global-targets");
const home = path.resolve("/tmp/global home");
test("absolute overrides and malformed root aliases fail closed", () => {
  assert.equal(globalTarget("claude", { HOME: home, CLAUDE_CONFIG_DIR: path.join(home, "claude") }).rootDir, path.join(home, "claude"));
  assert.throws(() => globalTarget("codex", { HOME: home, CODEX_HOME: "relative" }), /absolute/);
  assert.throws(() => globalTarget("codex", { HOME: home, CODEX_HOME: path.join(home, ".agents/skills/z-codebase-memory") }), /aliases/);
  assert.throws(() => globalTarget("missing", { HOME: home }), /unsupported/);
  for (const removed of ["omp", "pi"]) assert.throws(() => globalTarget(removed, { HOME: home }), /unsupported/);
  assert.throws(() => globalTarget("claude", {}), /HOME/);
});
