// `medra agents kiro`: the Kiro agent medra-flow's sub-agents run as. Kiro asks the user to approve
// every shell command a sub-agent runs, and the prompt hides behind the running sub-agent, so a
// dispatch looks hung. This agent pre-approves exactly what the briefs run — the engine, the
// project's test command and checks, read-only git — and leaves every other command to a prompt.
// One file in the universal format both Kiro engines load: v2 reads `toolsSettings.shell`
// (regexes), v3 reads `permissions.rules` (globs), the same translation `kiro-cli agent upgrade` makes.
import fs from 'node:fs';
import path from 'node:path';
import { refused, finding, loadConfig, writeAtomic, rel } from './core.js';

export const KIRO_AGENT = 'medra-subagent';
const MARKER = 'Managed by medra-flow';
const NAV = ['cd'];
const GIT_READ = ['git status', 'git diff', 'git log', 'git show', 'git rev-parse', 'git ls-files'];
const ENGINE = ['node *medra-flow/scripts/medra.mjs', 'MEDRA_SUBAGENT=1 node *medra-flow/scripts/medra.mjs'];

const escapeRe = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
/** `cmd` and `cmd <anything>`: a glob's `*` becomes `.*`, everything else is literal. */
const toRegex = (glob) => `${glob.split('*').map(escapeRe).join('.*')}( .*)?`;

export function kiroAgent(root) {
  const { testing } = loadConfig(root);
  const checks = (Array.isArray(testing.checks) ? testing.checks : [testing.checks]).filter((c) => typeof c === 'string' && c.trim());
  const project = [testing.mode !== 'none' ? testing.command : null, ...checks].filter(Boolean).map((c) => c.trim());
  const commands = [...new Set([...NAV, ...ENGINE, ...project, ...GIT_READ])];
  return {
    name: KIRO_AGENT,
    description: `medra-flow sub-agent (implementer, reviewer, security, harvest). ${MARKER}: regenerate with \`medra agents kiro\`; hand edits are overwritten.`,
    prompt: null,
    tools: ['read', 'write', 'shell', 'grep', 'glob'],
    allowedTools: ['read', 'write', 'grep', 'glob'],
    toolsSettings: { shell: { allowedCommands: commands.map(toRegex) } },
    resources: [],
    model: null,
    permissions: {
      rules: [
        { capability: 'shell', match: commands.flatMap((c) => [c, `${c} *`]), effect: 'allow' },
        { capability: 'fs_read', effect: 'allow' },
        { capability: 'fs_write', effect: 'allow' },
      ],
    },
  };
}

/** Writes `.kiro/agents/medra-subagent.json` in the project; refuses to replace a file it did not write. */
export function writeKiroAgent(root, { force = false } = {}) {
  const file = path.join(root, '.kiro', 'agents', `${KIRO_AGENT}.json`);
  const content = `${JSON.stringify(kiroAgent(root), null, 2)}\n`;
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  if (current === content) return { agent: KIRO_AGENT, file: rel(root, file), changed: false };
  if (current !== null && !current.includes(MARKER) && !force) {
    throw refused([finding('agents.foreign', `${rel(root, file)} exists and was not written by medra-flow`, { file: rel(root, file), remediation: 'Rename it, or pass --force to replace it' })]);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeAtomic([[file, content]]);
  const allowed = kiroAgent(root).permissions.rules[0].match.filter((m) => !m.endsWith(' *'));
  return { agent: KIRO_AGENT, file: rel(root, file), changed: true, allowed_commands: allowed };
}
