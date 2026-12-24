/**
 * Shared harness for ship-kit integration tests: build a Unity-marker sandbox
 * and drive the real CLI by absolute path from a FOREIGN cwd (so a test also
 * proves the packaged agents/ is resolved from the module root, not from cwd).
 */

const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const { spawnSync } = require("child_process");
const { projectCliEnv } = require("./project-cli-env.cjs");

const KIT_ROOT = path.resolve(__dirname, "../../..");
const SHIP = path.join(__dirname, "ship-kit.cjs");

function sandbox() {
 const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "z-ship-")));
 fs.mkdirSync(path.join(dir, "ProjectSettings"), { recursive: true });
 fs.writeFileSync(
  path.join(dir, "ProjectSettings/ProjectVersion.txt"),
  "m_EditorVersion: 2022.3\n",
 );
 return dir;
}

// Run from os.tmpdir() (a cwd with no kits/) so the kits source must resolve from the
// module package root for the install to find any source at all.
// The CLI has no default kit; the harness installs `general` unless the test picks kits itself
// or the target already has a lock, whose kits the CLI then reuses.
const OWN_SELECTION = ["--kit", "--select", "--uninstall", "--follow", "--inventory", "--help"];
function ship(target, args = [], { defaultKit = "general" } = {}) {
 const isolated = projectCliEnv();
 try {
  const withHost = args.includes("--target") ? args : ["--target", "claude", ...args];
  const host = withHost[withHost.indexOf("--target") + 1].split(",")[0];
  const locked = fs.existsSync(path.join(target, "." + host, "zak-lock-z-agent-kit.json"));
  const flags = !defaultKit || locked || withHost.some((arg) => OWN_SELECTION.includes(arg)) ? withHost
   : [...withHost, "--kit", defaultKit];
  const r = spawnSync("node", [SHIP, target, ...flags], {
   encoding: "utf8",
   cwd: os.tmpdir(),
   env: isolated.env,
  });
  return { code: r.status, out: `${r.stdout || ""}${r.stderr || ""}` };
 } finally {
  isolated.cleanup();
 }
}

// Map a kit-relative path (skills/, rules/, agents/, zak-lock-z-agent-kit.json) to its Claude project location.
function installed(target, rel) {
 return path.join(target, ".claude", rel);
}
// Project locks key payload paths repository-relative.
function lockKey(rel) {
 return ".claude/" + rel;
}
// Project-relative location (also the project lock key) of a kit-relative path for one host.
function placed(host, rel) {
 const dir = rel.split("/")[0], rest = rel.slice(dir.length + 1);
 if (host === "codex") return dir === "skills" ? `.agents/skills/${rest}` : `.codex/${dir === "rules" ? "z-rules" : dir}/${rest}`;
 return `.claude/${rel}`;
}
function readLock(target) {
 return JSON.parse(fs.readFileSync(installed(target, "zak-lock-z-agent-kit.json"), "utf8"));
}
function sha(buf) {
 return "sha256:" + crypto.createHash("sha256").update(buf).digest("hex");
}
function cleanup(...dirs) {
 for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
}

module.exports = { KIT_ROOT, SHIP, sandbox, ship, installed, lockKey, placed, readLock, sha, cleanup };
