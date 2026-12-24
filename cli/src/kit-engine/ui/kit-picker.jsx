import { log } from "@clack/prompts";
import { clean, HOST_LABELS } from "./ui-session.jsx";
import { checkboxList } from '../../zak/ui/checkbox-list.js';
import { kitOptions } from "./kit-selection.js";

/** @returns {Promise<string[] | null>} Exact kit ids, or null on cancellation. Nothing starts selected. */
export async function selectKits({ kits, installed = [], targets, scope, operation }) {
  const options = kitOptions(kits);
  if (!Array.isArray(installed) || installed.some((id) => typeof id !== "string"))
    throw new TypeError("Installed kits must be an array of ids.");
  const hosts = targets.map(target => HOST_LABELS[target] || target).join(", ");
  const message = clean(`${hosts}: select kits · ${operation || "install"} · ${scope || "project"}`);
  if (installed.length) log.info(clean(`Installed${targets.length > 1 ? " across selected targets" : ""}: ${installed.join(", ")}`));
  return checkboxList({
    message,
    options: options.map(({ id, label }) => ({ value: id, label: clean(label) })),
    initialValues: [],
    required: true,
  });
}
