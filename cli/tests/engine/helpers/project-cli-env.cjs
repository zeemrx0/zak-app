const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ISOLATED_KEYS = [
  "ZAK_ROOT",
  "XDG_DATA_HOME",
  "CODEX_HOME",
  "CLAUDE_CONFIG_DIR",
];

function projectCliEnv(overrides = {}) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "z-project-cli-home-")));
  const env = { ...process.env, HOME: home };
  for (const key of ISOLATED_KEYS) delete env[key];
  Object.assign(env, overrides);
  return {
    home,
    env,
    cleanup() {
      fs.rmSync(home, { recursive: true, force: true });
    },
  };
}

module.exports = { projectCliEnv };
