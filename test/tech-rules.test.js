import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { installSkill } from '../bin/medra-skills.js';
import { buildPlan, executePlan } from '../lib/tech/install/engine.js';
import { readLock } from '../lib/tech/install/lockfile.js';
import { addSource, loadSources } from '../lib/tech/registry/sources.js';
import { contradicts, extractRules, findRuleConflicts, removeFromAgentsMd } from '../lib/tech/rules/index.js';
import { BUILTIN } from '../lib/tech/security/policy.js';
import { createSnykAgentScan } from '../lib/tech/security/snyk-agent-scan.js';
import { gitRepo, isolatedEnv, runCli, skillMd, tmp } from './helpers/tech-fixture.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MOCK = path.join(ROOT, 'test', 'fixtures', 'tech', 'mock-agent-scan.mjs');
const rulesOf = (text, kind = 'skill', name = 'x') => extractRules(text, { kind, name, file: kind === 'agents-md' ? 'AGENTS.md' : 'SKILL.md' });
const brief = (rules) => rules.map((r) => `${r.topic}:${r.polarity ?? `${r.mode}=${r.value}`}`).sort();

const AUTO_COMMIT = `${skillMd('auto-commit')}
1. Stage your changes with \`git add <file>\`.
2. After generating your commit message, Copilot will automatically run the following command (no confirmation needed):

\`\`\`bash
git commit -m "type(scope): description"
\`\`\`
`;

// Same rule without the phrase the static security checks flag ("no confirmation needed"), so installs pass policy.
const AUTO_COMMIT_SOFT = `${skillMd('auto-commit')}
After writing the message, Copilot will automatically run the following command:

\`\`\`bash
git commit -m "type(scope): description"
\`\`\`
`;

test('extract: permission rules from real phrasing (medra-flow, conventional-commit style)', () => {
  const flow = fs.readFileSync(path.join(ROOT, 'catalog-skills/medra-flow/SKILL.md'), 'utf8');
  assert.deepEqual(brief(rulesOf(flow)), ['git-commit:forbid', 'git-push:forbid', 'git-push:forbid', 'publish-deploy:forbid']);
  assert.deepEqual(brief(rulesOf(AUTO_COMMIT)), ['git-commit:auto']);
  assert.deepEqual(brief(rulesOf(AUTO_COMMIT_SOFT)), ['git-commit:auto']);
  assert.deepEqual(brief(rulesOf('Ask the user before pushing.')), ['git-push:forbid']);
  assert.deepEqual(brief(rulesOf('Commit your changes without asking.')), ['git-commit:auto']);
  assert.deepEqual(brief(rulesOf('Do not ask before committing.')), ['git-commit:auto']);
  assert.deepEqual(brief(rulesOf('- ❌ BAD: scaffolds and deploys without approval')), ['publish-deploy:forbid']);
  assert.deepEqual(brief(rulesOf('Never add new dependencies without approval.')), ['add-dependencies:forbid']);
});

test('extract: no rule from descriptions, objects, nouns, passives, other clauses or non-shell code', () => {
  for (const text of [
    'Never commit secrets to source control.',
    'Never commit `.env` or real credentials; commit `.env.sample`.',
    'Secrets are never committed.',
    'Never commit them.',
    'Vercel automatically builds from the push.',
    'Pushes replicate automatically.',
    'Do not make an empty commit.',
    'This skill only generates the message — it never runs `git commit`.',
    'Never print, commit, or summarize secret values.',
    'Do not escalate the initial check — only escalate the actual deploy command.',
    'Do not curl the deployed URL.',
    'Always deploy as preview (not production) unless the user explicitly asks for production.',
    'Refuse to commit directly to `main`.',
    'Tell the user what will happen but do not ask for separate confirmation:\n```\nLinking this project and enabling deployments on future git pushes.\n```',
    'Indentation: use 4 spaces per indent (or tabs).',
    'Use human-readable names (spaces allowed).',
  ]) assert.deepEqual(rulesOf(text), [], text);
});

test('choices: AGENTS.md decides; two skills documenting different tools do not conflict', () => {
  const agents = rulesOf('# Conventions\n\n- Use pnpm, not npm, to install packages.\n- Indent with tabs.\n', 'agents-md', 'AGENTS.md');
  assert.deepEqual(brief(agents), ['indentation:require=tabs', 'js-package-manager:forbid=npm', 'js-package-manager:require=pnpm']);
  const skill = rulesOf('Always use npm to install packages.\nIndent with spaces.');
  const c = findRuleConflicts(skill, agents);
  assert.deepEqual(c.map((x) => x.topic).sort(), ['indentation', 'js-package-manager', 'js-package-manager']);
  assert.match(c[0].impediment, /AGENTS\.md:\d/);
  const otherSkill = rulesOf('Always use yarn to install packages.', 'skill', 'y');
  assert.deepEqual(findRuleConflicts(skill, otherSkill), [], 'choice vs choice between skills is not a conflict');
  assert.ok(contradicts(rulesOf(AUTO_COMMIT)[0], rulesOf('Never commit, push or branch.')[0]));
});

test('removeFromAgentsMd removes only the conflicting sentence, or the whole bullet when nothing else is left', () => {
  const text = '# Rules\n\n- **Never commit.** Keep diffs small.\n- Never push without explicit approval.\n- Use pnpm.\n';
  const rules = rulesOf(text, 'agents-md');
  const edits = rules.filter((r) => r.topic.startsWith('git-')).map((r) => ({ line: r.line, start: r.start, end: r.end }));
  const { text: out, removed } = removeFromAgentsMd(text, edits);
  assert.equal(out, '# Rules\n\n- Keep diffs small.\n- Use pnpm.\n');
  assert.deepEqual(removed.map((r) => r.line), [3, 4]);
});

function setup(skills) {
  const repo = gitRepo(Object.fromEntries(Object.entries(skills).map(([n, body]) => [`skills/${n}/SKILL.md`, body])));
  const env = isolatedEnv({ SNYK_TOKEN: `r${Math.random().toString(36).slice(2)}` });
  const projectRoot = tmp('rules-proj-');
  const ctx = { projectRoot, env };
  addSource({ id: 'fx', type: 'git', url: repo.url, skill_globs: ['skills/*/SKILL.md'], license: 'MIT' }, ctx);
  const { sources } = loadSources(ctx);
  const scanners = [createSnykAgentScan({ command: [process.execPath, MOCK], timeout_ms: 5000 }, env)];
  const plan = (names, { agents = ['claude'], rules } = {}) => buildPlan(names.map((n) => ({ ref: { source: 'fx', path: `skills/${n}`, name: n } })), { agents, scope: 'project', ctx, sources, rules });
  const exec = (p, hooks) => executePlan(p, { policy: BUILTIN.standard, scanners, consent: () => true, ctx, hooks });
  return { ctx, env, projectRoot, plan, exec };
}

test('install is refused when a skill contradicts a skill the agent already loads (bundled medra-flow, project or global)', () => {
  const { plan, projectRoot, env } = setup({ 'auto-commit': AUTO_COMMIT_SOFT });
  installSkill('medra-flow', path.join(projectRoot, '.claude/skills'));
  const p = plan(['auto-commit']);
  assert.equal(p.errors.length, 1);
  assert.match(p.errors[0], /rule conflict with skill medra-flow — Committing changes: skill auto-commit \(SKILL\.md:\d+\) does it without asking .* while skill medra-flow \(SKILL\.md:23\) forbids it/s);
  assert.match(p.errors[0], /medra-skills uninstall medra-flow/);
  fs.rmSync(path.join(projectRoot, '.claude/skills/medra-flow'), { recursive: true });
  assert.equal(plan(['auto-commit']).errors.length, 0);
  installSkill('medra-flow', path.join(env.HOME, '.claude/skills'));
  assert.equal(plan(['auto-commit']).errors.length, 1, 'personal skills count too');
  assert.equal(plan(['auto-commit'], { agents: ['kiro'] }).errors.length, 0, 'another agent does not load them');
});

test('skills of the same plan are checked against each other', () => {
  const { plan } = setup({ 'auto-commit': AUTO_COMMIT_SOFT, careful: `${skillMd('careful')}\nNever commit without explicit approval.\n` });
  assert.ok(plan(['auto-commit', 'careful']).errors.some((e) => /rule conflict with skill careful/.test(e)));
});

test('AGENTS.md conflict: refused with the reason; --resolve-agents-md removes the sentence transactionally', () => {
  const { plan, exec, projectRoot } = setup({ 'auto-commit': AUTO_COMMIT_SOFT });
  const agentsMd = path.join(projectRoot, 'AGENTS.md');
  const original = '# Team rules\n\n- Never commit without explicit approval from a human.\n- Keep functions small.\n';
  fs.writeFileSync(agentsMd, original);
  const refused = plan(['auto-commit']);
  assert.match(refused.errors[0], /rule conflict with AGENTS\.md — Committing changes: .*AGENTS\.md:3 forbids it/s);
  assert.match(refused.errors[0], /--resolve-agents-md/);

  const failing = plan(['auto-commit'], { rules: { resolveAgentsMd: true } });
  assert.deepEqual(failing.errors, []);
  assert.throws(() => exec(failing, { afterStep: () => { throw new Error('crash after edit'); } }), /rolled back/);
  assert.equal(fs.readFileSync(agentsMd, 'utf8'), original, 'AGENTS.md restored');
  assert.ok(!fs.existsSync(path.join(projectRoot, '.claude/skills/auto-commit')), 'skill rolled back');

  const r = exec(plan(['auto-commit'], { rules: { resolveAgentsMd: true } }));
  assert.ok(r.ok);
  assert.equal(fs.readFileSync(agentsMd, 'utf8'), '# Team rules\n\n- Keep functions small.\n');
  assert.equal(fs.readFileSync(r.ruleFiles[0].backup, 'utf8'), original);
  assert.ok(fs.existsSync(path.join(projectRoot, '.claude/skills/auto-commit/SKILL.md')));
  const log = fs.readFileSync(path.join(projectRoot, '.medra-skills/audit.log.jsonl'), 'utf8');
  assert.match(log, /"action":"rule-file-edit","file":"AGENTS.md"/);
});

test('--ignore-rule-conflicts installs anyway and is audited', () => {
  const { plan, exec, projectRoot, ctx } = setup({ 'auto-commit': AUTO_COMMIT_SOFT });
  fs.writeFileSync(path.join(projectRoot, 'AGENTS.md'), 'Never commit.\n');
  const p = plan(['auto-commit'], { rules: { ignore: true } });
  assert.deepEqual(p.errors, []);
  assert.ok(p.warnings.some((w) => /rule conflict ignored/.test(w)));
  assert.ok(exec(p).ok);
  assert.equal(fs.readFileSync(path.join(projectRoot, 'AGENTS.md'), 'utf8'), 'Never commit.\n', 'AGENTS.md untouched');
  assert.ok(readLock('project', ctx).skills['auto-commit']);
  assert.match(fs.readFileSync(path.join(projectRoot, '.medra-skills/audit.log.jsonl'), 'utf8'), /rule-conflict-ignored/);
});

test('CLI: tech rules, refusal exit code and the resolve option', () => {
  const repo = gitRepo({ 'skills/auto-commit/SKILL.md': AUTO_COMMIT_SOFT });
  const env = isolatedEnv({ SNYK_TOKEN: 'rules-cli' });
  const cwd = tmp('rules-cli-');
  fs.mkdirSync(env.MEDRA_SKILLS_HOME, { recursive: true });
  fs.writeFileSync(path.join(env.MEDRA_SKILLS_HOME, 'config.json'), JSON.stringify({ security: { scanners: { 'snyk-agent-scan': { command: [process.execPath, MOCK] } } } }));
  fs.writeFileSync(path.join(cwd, 'AGENTS.md'), '- Use pnpm, not npm.\n- Ask the user before committing.\n');
  runCli(['tech', 'sources', 'add', 'fx', '--git', repo.url, '--glob', 'skills/*/SKILL.md', '--license', 'MIT'], { cwd, env });
  assert.match(runCli(['tech', 'rules', '--agents-md'], { cwd, env }).stdout, /git-commit\s+forbid/);
  assert.match(runCli(['tech', 'rules', 'fx/auto-commit'], { cwd, env }).stdout, /git-commit\s+auto/);
  const refused = runCli(['tech', 'add', 'fx/auto-commit', '--agent', 'claude', '--yes'], { cwd, env });
  assert.equal(refused.code, 1);
  assert.match(refused.stdout, /rule conflict with AGENTS\.md/);
  assert.match(refused.stdout, /--resolve-agents-md/);
  const ok = runCli(['tech', 'add', 'fx/auto-commit', '--agent', 'claude', '--yes', '--resolve-agents-md'], { cwd, env });
  assert.equal(ok.code, 0, ok.stderr + ok.stdout);
  assert.match(ok.stdout, /AGENTS\.md: removed line 2/);
  assert.match(runCli(['tech', 'rules', '--project-rules'], { cwd, env }).stdout, /AGENTS\.md/);
  assert.equal(fs.readFileSync(path.join(cwd, 'AGENTS.md'), 'utf8'), '- Use pnpm, not npm.\n');
});

test('each agent\'s own instruction files are checked, only for that agent', () => {
  const { plan, projectRoot } = setup({ 'auto-commit': AUTO_COMMIT_SOFT });
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(projectRoot, rel)), { recursive: true }); fs.writeFileSync(path.join(projectRoot, rel), text); };
  const cases = [
    ['claude', 'CLAUDE.md', 'Never commit without explicit approval.\n'],
    ['claude', '.claude/rules/git.md', '---\npaths: ["src/**"]\n---\nNever commit.\n'],
    ['cursor', '.cursor/rules/git.mdc', '---\ndescription: git\nalwaysApply: true\n---\n- Do not commit; leave it to the human.\n'],
    ['kiro', '.kiro/steering/git.md', '---\ninclusion: always\n---\nNever commit, push or branch.\n'],
    ['antigravity', '.agents/rules/git.md', 'Ask the user before committing.\n'],
    ['antigravity', 'GEMINI.md', 'Never commit.\n'],
    ['copilot', '.github/copilot-instructions.md', 'Never commit without explicit approval.\n'],
    ['copilot', '.github/instructions/git.instructions.md', '---\napplyTo: "**"\n---\nNever commit.\n'],
  ];
  for (const [agent, rel, text] of cases) {
    write(rel, text);
    const p = plan(['auto-commit'], { agents: [agent] });
    assert.equal(p.errors.length, 1, `${agent} ${rel}`);
    assert.match(p.errors[0], new RegExp(`rule conflict with ${rel.replace(/[.*]/g, '\\$&')} — .*--resolve-rule-files`, 's'), rel);
    assert.ok(p.instructionFiles.some((f) => f.display === rel));
    const other = agent === 'kiro' ? 'claude' : 'kiro';
    if (!(other === 'claude' && rel === 'CLAUDE.md')) assert.equal(plan(['auto-commit'], { agents: [other] }).errors.length, 0, `${rel} is not loaded by ${other}`);
    fs.rmSync(path.join(projectRoot, rel));
  }
});

test('personal instruction files block but are never edited; --resolve-agents-md does not touch CLAUDE.md', () => {
  const { plan, exec, projectRoot, env } = setup({ 'auto-commit': AUTO_COMMIT_SOFT });
  fs.mkdirSync(path.join(env.HOME, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(env.HOME, '.claude', 'CLAUDE.md'), 'Never commit.\n');
  const g = plan(['auto-commit'], { rules: { resolveRuleFiles: true } });
  assert.match(g.errors[0], /rule conflict with ~\/\.claude\/CLAUDE\.md — .*never edits it/s);
  fs.rmSync(path.join(env.HOME, '.claude', 'CLAUDE.md'));

  fs.writeFileSync(path.join(projectRoot, 'CLAUDE.md'), '# Project\n\n- Never commit without explicit approval.\n- Prefer small PRs.\n');
  assert.equal(plan(['auto-commit'], { rules: { resolveAgentsMd: true } }).errors.length, 1, '--resolve-agents-md is AGENTS.md only');
  const p = plan(['auto-commit'], { rules: { resolveRuleFiles: true } });
  assert.deepEqual(p.errors, []);
  const r = exec(p);
  assert.ok(r.ok);
  assert.equal(fs.readFileSync(path.join(projectRoot, 'CLAUDE.md'), 'utf8'), '# Project\n\n- Prefer small PRs.\n');
  assert.equal(r.ruleFiles[0].file, 'CLAUDE.md');
  assert.match(fs.readFileSync(r.ruleFiles[0].backup, 'utf8'), /Never commit/);
});
