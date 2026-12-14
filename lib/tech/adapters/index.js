// Agent adapters: descriptive only (paths, detection, format rules, limitations). The install engine does the
// file work. Write dirs equal the bundled installer's TARGETS for the same agents, so `medra-skills status`
// sees bundled and external skills side by side. Sources: docs/technology-skills/AGENT-COMPATIBILITY.md.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CliError, EXIT } from '../util.js';

const onPath = (bin) => {
  try {
    execFileSync(process.platform === 'win32' ? 'where' : 'which', [bin], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

function homeOf(env) {
  return env.HOME || env.USERPROFILE || os.homedir();
}

/** Base rule set shared by every agent (agentskills.io, tightened by Kiro / VS Code / Cursor). */
function commonProblems(meta) {
  const p = [];
  if (!meta.description) p.push('description is required');
  if (meta.description && meta.description.length > 1024) p.push('description exceeds 1024 characters');
  return p;
}

const def = (a) => ({ validate: (meta) => ({ problems: commonProblems(meta), warnings: a.warn?.(meta) ?? [] }), ...a });

export const ADAPTERS = {
  claude: def({
    id: 'claude',
    rules: {
      project: ['CLAUDE.md', '.claude/CLAUDE.md', 'CLAUDE.local.md', { dir: '.claude/rules', suffix: '.md', recursive: true }],
      global: (h) => [path.join(h, '.claude', 'CLAUDE.md'), { dir: path.join(h, '.claude', 'rules'), suffix: '.md', recursive: true }],
    },
    label: 'Claude Code',
    project: '.claude/skills',
    global: (h) => path.join(h, '.claude', 'skills'),
    reads: { project: ['.claude/skills'], global: (h) => [path.join(h, '.claude', 'skills')] },
    detect: (h) => ({ dirs: [path.join(h, '.claude')], bins: ['claude'] }),
    warn: (m) => (m.description && m.description.length > 1536 ? ['listing truncates description + when_to_use at 1,536 chars'] : []),
    limitations: [
      'Personal skills (~/.claude/skills) are not available in Cowork or cloud sessions.',
      'Precedence: enterprise > personal > project; a project skill is shadowed by a personal one with the same name.',
      'Never writes to ~/.claude/skills/synced/ (overwritten by claude.ai sync).',
    ],
  }),
  kiro: def({
    id: 'kiro',
    rules: {
      project: [{ dir: '.kiro/steering', suffix: '.md', recursive: false }],
      global: (h) => [{ dir: path.join(h, '.kiro', 'steering'), suffix: '.md', recursive: false }],
    },
    label: 'Kiro',
    project: '.kiro/skills',
    global: (h) => path.join(h, '.kiro', 'skills'),
    reads: { project: ['.kiro/skills', '.agents/skills'], global: (h) => [path.join(h, '.kiro', 'skills'), path.join(h, '.agents', 'skills')] },
    detect: (h) => ({ dirs: [path.join(h, '.kiro')], bins: ['kiro', 'kiro-cli'] }),
    limitations: [
      '.agents/skills is read by Kiro CLI >= 3.7.1 only; .kiro/skills wins over .agents/skills within a scope.',
      'Custom agents load skills only with skill:// entries in their resources field (not edited by medra-skills).',
      'Global skills are not available on Kiro Web or Mobile; Kiro Agent refuses skills from untrusted checkouts.',
    ],
  }),
  antigravity: def({
    id: 'antigravity',
    rules: {
      project: ['GEMINI.md', { dir: '.agents/rules', suffix: '.md', recursive: false }],
      global: (h) => [path.join(h, '.gemini', 'AGENTS.md'), path.join(h, '.gemini', 'GEMINI.md'), { dir: path.join(h, '.gemini', 'config', 'rules'), suffix: '.md', recursive: false }],
    },
    label: 'Antigravity',
    project: '.agents/skills',
    global: (h) => path.join(h, '.gemini', 'config', 'skills'),
    reads: { project: ['.agents/skills'], global: (h) => [path.join(h, '.gemini', 'config', 'skills'), path.join(h, '.agents', 'skills')] },
    detect: (h) => ({ dirs: [path.join(h, '.gemini', 'config'), path.join(h, '.gemini', 'antigravity')], bins: ['agy'] }),
    hint: 'Antigravity CLI: run /skills reload (or start a new conversation) to pick up new skills.',
    limitations: [
      'A workspace .agents/skills.json manifest (include_only / exclude) can hide installed skills.',
      'Preloaded body limit 24 KB; skills, subagents, workflows and MCP tools share a 20,000-token budget.',
      'CLI-only global dirs (~/.gemini/antigravity-cli/skills, ~/.gemini/skills) are not written: the App does not read them.',
    ],
  }),
  copilot: def({
    id: 'copilot',
    rules: {
      project: ['.github/copilot-instructions.md', { dir: '.github/instructions', suffix: '.instructions.md', recursive: true }],
      global: () => [],
    },
    label: 'GitHub Copilot',
    project: '.github/skills',
    global: (h) => path.join(h, '.copilot', 'skills'),
    reads: {
      project: ['.github/skills', '.claude/skills', '.agents/skills'],
      global: (h) => [path.join(h, '.copilot', 'skills'), path.join(h, '.agents', 'skills')],
    },
    detect: (h) => ({ dirs: [path.join(h, '.copilot')], bins: ['copilot'] }),
    limitations: [
      'Also reads .claude/skills and .agents/skills: installing for Claude or Antigravity too makes Copilot see duplicates.',
      'Personal skills reach Copilot cloud agent sessions only through the dotfiles repository.',
      'VS Code silently ignores a skill whose name does not match its folder (medra-skills installs under the frontmatter name).',
    ],
  }),
  cursor: def({
    id: 'cursor',
    rules: {
      project: [{ dir: '.cursor/rules', suffix: '.mdc', recursive: true }],
      global: () => [], // user rules live in Cursor settings, not in files
    },
    label: 'Cursor',
    project: '.cursor/skills',
    global: (h) => path.join(h, '.cursor', 'skills'),
    reads: {
      project: ['.cursor/skills', '.agents/skills', '.claude/skills', '.codex/skills'],
      global: (h) => ['.cursor', '.agents', '.claude', '.codex'].map((d) => path.join(h, d, 'skills')),
    },
    detect: (h) => ({ dirs: [path.join(h, '.cursor')], bins: ['cursor', 'cursor-agent'] }),
    limitations: [
      'cursor.com/docs redirects to docs.grok.com ("Cursor is now Grok Build"); paths verified there on 2026-12-14, pending confirmation on a real install.',
      'Skills are installed as Agent Skills; they are not converted to Rules (.cursor/rules/*.mdc), Commands or Subagents (different semantics).',
      'Also reads .claude/skills and .agents/skills: installing for Claude or Antigravity too makes Cursor see duplicates.',
      '~/.cursor/skills syncs to cloud agents only with "Sync Skills for Cloud Agents"; ~/.agents/skills never syncs.',
    ],
  }),
};

export const AGENT_IDS = Object.keys(ADAPTERS);

export function getAdapter(id) {
  const a = ADAPTERS[id];
  if (!a) throw new CliError(EXIT.USAGE, `unknown agent: ${id} (supported: ${AGENT_IDS.join(', ')})`);
  return a;
}

/** Directory an adapter writes to for a scope. */
export function writeDir(adapter, scope, { projectRoot, env }) {
  return scope === 'global' ? adapter.global(homeOf(env)) : path.join(projectRoot, adapter.project);
}

/** Directories an agent reads skills from for a scope (absolute). */
export function readDirs(adapter, scope, { projectRoot, env }) {
  return scope === 'global' ? adapter.reads.global(homeOf(env)) : adapter.reads.project.map((d) => path.join(projectRoot, d));
}

/**
 * Instruction files (rules, memory, steering) an agent loads, besides AGENTS.md, that exist on disk.
 * → [{ file (absolute), display, scope }]. Sources: docs/technology-skills/AGENT-COMPATIBILITY.md §6.
 */
export function instructionFiles(adapter, scope, { projectRoot, env }) {
  const home = homeOf(env);
  const specs = scope === 'global' ? adapter.rules.global(home) : adapter.rules.project.map((x) => (typeof x === 'string' ? path.join(projectRoot, x) : { ...x, dir: path.join(projectRoot, x.dir) }));
  const out = [];
  const display = (f) => (scope === 'global' ? `~/${path.relative(home, f).split(path.sep).join('/')}` : path.relative(projectRoot, f).split(path.sep).join('/'));
  const walk = (dir, suffix, recursive) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory() && recursive) walk(full, suffix, recursive);
      else if (e.isFile() && e.name.endsWith(suffix)) out.push(full);
    }
  };
  for (const sp of specs) {
    if (typeof sp === 'string') { if (fs.existsSync(sp) && fs.statSync(sp).isFile()) out.push(sp); } else walk(sp.dir, sp.suffix, sp.recursive);
  }
  return out.sort().map((file) => ({ file, display: display(file), scope }));
}

export function detectAgent(adapter, { env = process.env, checkPath = true } = {}) {
  const { dirs, bins } = adapter.detect(homeOf(env));
  const evidence = [...dirs.filter((d) => fs.existsSync(d)), ...(checkPath ? bins.filter(onPath).map((b) => `${b} on PATH`) : [])];
  return { installed: evidence.length > 0, evidence };
}

/** Parse --agent a,b / --all-agents into adapter ids. --all-agents = agents detected on this machine. */
export function selectAgents({ agent, allAgents }, { env = process.env } = {}) {
  if (agent && allAgents) throw new CliError(EXIT.USAGE, 'use --agent or --all-agents, not both');
  if (agent) return [...new Set(String(agent).split(',').map((s) => s.trim()).filter(Boolean))].map((id) => getAdapter(id).id);
  if (allAgents) {
    const found = AGENT_IDS.filter((id) => detectAgent(ADAPTERS[id], { env }).installed);
    if (!found.length) throw new CliError(EXIT.ENV, `no supported agent detected (${AGENT_IDS.join(', ')}); use --agent`);
    return found;
  }
  throw new CliError(EXIT.USAGE, `choose target agents with --agent <${AGENT_IDS.join('|')}>[,…] or --all-agents`);
}

/**
 * For the planned write dirs, which agents would see the same skill more than once.
 * → [{ agent, dirs: [...] }]
 */
export function duplicateVisibility(agentIds, plannedDirs, scope, ctx) {
  const planned = new Set(plannedDirs.map((d) => path.resolve(d)));
  const out = [];
  for (const id of AGENT_IDS) {
    const seen = readDirs(ADAPTERS[id], scope, ctx).map((d) => path.resolve(d)).filter((d) => planned.has(d));
    // Unselected agents count too: Copilot reads .claude/skills even if only Claude was asked for.
    if (seen.length > 1) out.push({ agent: id, selected: agentIds.includes(id), dirs: seen });
  }
  return out;
}
