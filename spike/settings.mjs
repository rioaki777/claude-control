import path from 'node:path';
const command = `node "${path.join(import.meta.dirname, 'hook.mjs').replaceAll('\\', '/')}"`;
const events = ['SessionStart', 'SessionEnd', 'UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'PostToolUse', 'Stop', 'StopFailure', 'Interrupt', 'Notification', 'SubagentStop', 'TaskCreated', 'TaskCompleted'];
export const settings = {
  hooks: Object.fromEntries(events.map(e => [e, [{ hooks: [{ type: 'command', command, timeout: 86400 }] }]])),
  permissions: { allow: ['Bash(cctl overview:*)'] },
};
