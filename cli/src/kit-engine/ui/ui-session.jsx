export const HOST_LABELS = { codex: "Codex", claude: "Claude Code" };
export const clean = (value) => String(value ?? "")
  .replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))/g, "")
  .replace(/[\x00-\x1f\x7f-\x9f]/g, " ");
