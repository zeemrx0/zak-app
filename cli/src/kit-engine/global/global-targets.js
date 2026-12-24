/** Native user-scope destinations from the canonical target contract, scoped to this kit source. */
const contract = require("../shared/target-contract");
const { sourceName, runEnvironment } = require("../shared/kit-source");
const globalTarget = (name, env = runEnvironment()) => contract.globalTarget(name, env, sourceName());
module.exports = { globalTarget };
