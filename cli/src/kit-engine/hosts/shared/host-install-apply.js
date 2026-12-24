/** Guarded per-file commits, never a claim of multi-file transactionality. */
const fs = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");
const {
  destination,
  inspectPath,
  unchanged,
  equalBytes,
} = require("./host-install-safety");
const { siblingOwners, sharedHookHeld } = require("./sibling-locks");
function removeOwned(file, identity) {
  if (!identity) return;
  try {
    const stat = fs.lstatSync(file);
    if (stat.ino === identity.ino && stat.dev === identity.dev && stat.isFile())
      fs.unlinkSync(file);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
}

/** `onWrite` runs once the content is in place, so a failure to clean up afterwards does not hide the write. */
function atomicWrite(file, content, before, onWrite = () => {}) {
  inspectPath(file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = path.join(path.dirname(file), `.z-tmp.${randomUUID()}`);
  let fd, tempIdentity;
  try {
    const mode = before === null ? 0o644 : fs.statSync(file).mode & 0o777;
    fd = fs.openSync(temp, "wx", mode);
    tempIdentity = fs.fstatSync(fd);
    fs.writeFileSync(fd, content);
    fs.closeSync(fd);
    fd = undefined;
    unchanged(file, before);
    // Atomic no-clobber creation: a new concurrent destination must win, not be replaced.
    if (before === null) fs.linkSync(temp, file);
    else fs.renameSync(temp, file);
    onWrite();
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    // Preserve observed collisions/replacements; hostile concurrent swaps are unsupported.
    removeOwned(temp, tempIdentity);
  }
}
function applyHost(root, target, plan, { fault = () => {}, verify = () => {}, beforeApply = () => {}, onChange = () => {} } = {}) {
  const guard = destination(root, target, target.guard, true);
  inspectPath(guard);
  fs.mkdirSync(path.dirname(guard), { recursive: true });
  let fd;
  try {
    fd = fs.openSync(guard, "wx", 0o600);
  } catch (e) {
    if (e.code === "EEXIST")
      throw new Error(
        "host operation guard exists; confirm no live writer before manual recovery",
      );
    throw e;
  }
  const identity = fs.fstatSync(fd);
  const changed = [];
  try {
    fs.writeFileSync(
      fd,
      JSON.stringify({ pid: process.pid, target: target.name }) + "\n",
    );
    fs.closeSync(fd);
    fd = undefined;
    for (const [rel, before] of plan.snapshots)
      unchanged(destination(root, target, rel, true), before);
    beforeApply();
    verify();
    // Files may have appeared in the context folder since planning, so the size cap is checked again before any write.
    const capIssue = plan.recheck?.();
    if (capIssue) throw new Error(capIssue);
    // Another source may have finished since planning: the shared hook files go only when no source lists them now.
    const held = plan.operations.some((op) => op.ifLast) && sharedHookHeld(siblingOwners(root, target));
    const lock = destination(root, target, target.lock, true);
    const before = plan.snapshots.get(target.lock);
    for (const op of plan.operations) {
      if (op.ifLast && held) continue;
      const file = destination(root, target, op.rel, op.kind !== "file");
      fault("before", op.rel);
      unchanged(file, op.before);
      const done = () => { changed.push(op.rel); onChange(op.rel, op.after); };
      if (op.after === null) { fs.unlinkSync(file); done(); }
      else atomicWrite(file, op.after, op.before, done);
      fault("after", op.rel);
    }
    fault("before", target.lock);
    verify();
    unchanged(lock, before);
    if (!equalBytes(before, plan.lockBytes)) {
      if (plan.lockBytes === null) {
        if (before !== null) fs.unlinkSync(lock);
      } else atomicWrite(lock, plan.lockBytes, before);
    }
    fault("after", target.lock);
    return changed;
  } catch (e) {
    throw new Error(
      `${e.message}; operation incomplete; changed paths: ${changed.join(", ") || "none"}. ` +
        "Committed ownership was not advanced unless the final lock write completed. Preview before retry/adoption.",
    );
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    removeOwned(guard, identity);
  }
}
module.exports = { applyHost, atomicWrite };
