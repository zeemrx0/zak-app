const fs = require("node:fs");
const path = require("node:path");

const DIR = path.join(__dirname, "../fixtures/head-codex-installs");

/**
 * Writes an install captured from the previous installer release into `root`. The bundles hold the exact files
 * and locks that release produced, so migration tests start from real state rather than hand-built locks.
 */
function restoreHeadInstall(name, root) {
  const { files } = JSON.parse(fs.readFileSync(path.join(DIR, `${name}.json`), "utf8"));
  for (const [rel, text] of Object.entries(files)) {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return files;
}
module.exports = { restoreHeadInstall };
