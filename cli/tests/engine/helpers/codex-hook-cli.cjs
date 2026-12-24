const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { projectCliEnv } = require("./project-cli-env.cjs");

const SHIP = path.join(__dirname, "ship-kit.cjs");

/**
 * A disposable project plus disposable HOME that drive the real ship-kit CLI for the Codex target.
 * `homeName` puts HOME in a subdirectory with that exact name, for a name that needs special characters.
 */
function codexHookSandbox(t, { homeName } = {}) {
  const isolated = projectCliEnv();
  if (homeName) {
    isolated.home = path.join(isolated.home, homeName);
    fs.mkdirSync(isolated.home);
    isolated.env.HOME = isolated.home;
  }
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "z-codex-hook-")));
  t.after(() => { isolated.cleanup(); fs.rmSync(root, { recursive: true, force: true }); });
  const ship = (args) => {
    const result = spawnSync(process.execPath, [SHIP, ...args, "--target", "codex", "--json"], { cwd: os.tmpdir(), env: isolated.env, encoding: "utf8" });
    return { code: result.status, out: result.stdout + result.stderr, report: result.stdout.trim().startsWith("{") ? JSON.parse(result.stdout) : null };
  };
  const hook = (script, args, cwd) => spawnSync(process.execPath, [script, ...args], { cwd: os.tmpdir(), env: isolated.env, encoding: "utf8",
    input: JSON.stringify({ cwd }) });
  return {
    root, home: isolated.home, hook,
    project: (...args) => ship([root, ...args]),
    at: (dir, ...args) => ship([dir, ...args]),
    global: (...args) => ship(["--global", ...args]),
    path: (...parts) => path.join(root, ...parts),
  };
}
/** The path segments that a registered hook command joins to find its script (a base64 JSON array in the command). */
const segmentsOf = (command) => JSON.parse(Buffer.from(/Buffer\.from\('([^']+)','base64'\)/.exec(command)[1], "base64").toString());
const scriptOf = (command) => segmentsOf(command).join("/");
module.exports = { codexHookSandbox, scriptOf, segmentsOf };
