const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { sandbox, ship, cleanup } = require("./helpers/ship-sandbox.cjs");
const { LEGACY_LOCK_NAMES } = require("../../src/kit-engine/shared/target-contract");
const SOURCE = "z-agent-kit";
const MESSAGE = /tier-based zAgentKit install found at [^\n]*; uninstall it with zak 0\.5\.x \(z-agent-kit 0\.9\.x\), then install again/;

for (const host of ["claude", "codex"]) {
  for (const name of LEGACY_LOCK_NAMES) {
    test(`${host}: ${name} blocks install, update and force`, () => {
      const project = sandbox();
      try {
        const dir = path.join(project, host === "claude" ? ".claude" : ".codex");
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, name), "{}\n");
        for (const extra of [[], ["--update"], ["--force"], ["--update", "--force"]]) {
          const run = ship(project, ["--target", host, "--kit", "general", ...extra]);
          assert.equal(run.code, 1, run.out);
          assert.match(run.out, MESSAGE);
        }
        assert.equal(fs.existsSync(path.join(dir, `zak-lock-${SOURCE}.json`)), false);
        assert.equal(fs.readFileSync(path.join(dir, name), "utf8"), "{}\n");
      } finally { cleanup(project); }
    });
  }
}
