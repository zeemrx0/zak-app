import { checkboxList } from './ui/checkbox-list.js';
import { text, isCancel } from '@clack/prompts';
import { outro, HOST_LABELS } from './ui/terminal-ui.mjs';
export { finishSession as finishKitSession, reportMessage } from './ui/terminal-ui.mjs';
export { beginSession, selectKits, selectResources, renderResults } from '../kit-engine/ui/installer-ui.jsx';
export async function promptKitPath({ initialValue, validate, input = process.stdin, output = process.stdout }) {
  const value = await text({ message: 'Path to a local kit source folder', initialValue, placeholder: './kit-source', validate, input, output });
  if (isCancel(value)) { outro('Source selection cancelled; nothing changed.', { output }); return null; }
  return value;
}
export async function selectInstalledTargets(hosts, { input = process.stdin, output = process.stdout, operation = 'update', source } = {}) {
  const selection = await checkboxList({
    message: operation === 'update' ? 'Select installed kits to update' : `Select targets for ${operation}`,
    options: hosts.map(value => ({ value, label: source ? `${HOST_LABELS[value]} · ${source}` : HOST_LABELS[value] })),
    initialValues: [], required: true, input, output,
  });
  if (selection === null) {
    outro(`${operation[0].toUpperCase()}${operation.slice(1)} cancelled; no kits changed.`, { output });
    return { code: 130, targets: [] };
  }
  return { code: 0, targets: selection };
}
