/**
 * The state of the run in progress: the kits root, the environment and the kit source it serves. zak runs hosts one
 * after another in its own process, so each run sets this state and restores the previous one when it ends.
 * A source is the single kit folder <kitsRoot>/<id>: it names the lock, the lock's source and the hook context file,
 * and only that kit is available. A run that names no source serves every kit of the root.
 */
const { KIT_ID, readKit } = require("../../shared/kit-layout");
const PACKAGE = "z-agent-kit";
let run = { kitsRoot: undefined, environment: undefined, source: null };

/** Starts a run; the returned function ends it. */
function enterKitRun({ kitsRoot, environment }) {
  const previous = run;
  run = { kitsRoot, environment, source: null };
  return () => { run = previous; };
}

const kitsRoot = () => run.kitsRoot;
const runEnvironment = () => run.environment;

function useKitSource(name) {
  if (typeof name !== "string" || !KIT_ID.test(name)) throw new Error("--source-name requires a kit id");
  try { readKit(kitsRoot(), name); }
  catch (error) { throw new Error(`unknown kit source ${name}: ${error.message}`); }
  run.source = name;
}

/** The lock and hook-context name of this source. */
function sourceName() { return run.source || PACKAGE; }

/** Lock provenance stamp. A kit has no version, and drift never depends on it. */
function sourceVersion() { return ""; }

/** The kit a single-kit source implies, or null for the whole root. */
function scopedKit() { return run.source; }

/** Restrict a kit list to what this source exposes. */
function sourceKits(ids) { return run.source ? ids.filter(id => id === run.source) : ids; }

module.exports = { enterKitRun, kitsRoot, runEnvironment, useKitSource, sourceName, sourceVersion, scopedKit, sourceKits };
