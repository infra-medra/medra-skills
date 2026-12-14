#!/usr/bin/env node
// Context benchmark: how many bytes enter each agent's context, per stage, for one change taken
// from propose to archive — with the @medra.dev/flow plugin + CLI, and with the medra-flow skill.
//
//   MEDRA_FLOW_BIN=…/harness/cli/bin/medra.js [TLC_SKILL_DIR=…/tlc-spec-driven] node bench/context.mjs [--code-kb 8] [--out docs/benchmarks/context.md]
//
// Method (see docs/benchmarks/context.md for the discussion):
// - One fixture project (full track, security-relevant, 8 tasks, contract, threat model), driven through
//   the flow CLI so both systems read the same docs/ tree at the same states.
// - flow: what its instructions make each agent load — the command skill, `medra step --json`, the
//   plugin pointers, the compiled `--md` packs (real output), the files its pipelines say to read.
// - medra-flow: what SKILL.md and the phase reference say to read. Its engine keeps flow's verbs and JSON
//   shapes, so the output of a shared verb (status, validate, gate, task done…) is measured on flow.
// - Documents an agent writes are identical in both systems and are left out. A sub-agent's answer
//   back to the main session is an estimate (RESULT_BYTES). Tokens ≈ bytes / 4.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildFixture, flowCli, git } from './fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILL = path.join(ROOT, 'catalog-skills', 'medra-flow');
const BIN = process.env.MEDRA_FLOW_BIN;
if (!BIN) {
  console.error('set MEDRA_FLOW_BIN to the flow CLI (…/cli/bin/medra.js)');
  process.exit(4);
}
const PLUGIN = [path.resolve(BIN, '..', '..', '..', 'plugins', 'medra'), path.resolve(BIN, '..', '..', 'plugin')]
  .find((d) => fs.existsSync(path.join(d, '.claude-plugin', 'plugin.json')));
const FLOW_VERSION = JSON.parse(fs.readFileSync(path.join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8')).version;
const TLC = process.env.TLC_SKILL_DIR || null;
const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt; };
const CODE_KB = Number(opt('code-kb', 8));
const LARGE = args.includes('--large');
const OUT = opt('out', null);
const RESULT_BYTES = 400; // a sub-agent's summary + YAML response block, back in the main session

const flow = flowCli(BIN);
const fx = buildFixture(flow, { codeKb: CODE_KB, large: LARGE });
const { root, change, dir } = fx;

// ---------------------------------------------------------------- ledger
const rows = [];
let stage = 'session';
const add = (system, agent, kind, label, bytes) => rows.push({ system, stage, agent, kind, label, bytes });
const size = (abs) => (fs.existsSync(abs) ? fs.statSync(abs).size : 0);
const B = (s) => Buffer.byteLength(s ?? '', 'utf8');
const P = (rel) => path.join(PLUGIN, rel);
const S = (rel) => path.join(SKILL, rel);
const D = (rel) => path.join(root, rel);
const resolvePtr = (ptr) => P(ptr.replace('${CLAUDE_PLUGIN_ROOT}/', ''));

const cli = (argv, env = {}) => {
  const r = flow(root, argv, { env });
  return r.out;
};
const skillCli = (argv, env = {}) => execFileSync(process.execPath, [S('scripts/medra.mjs'), ...argv, '--json'], { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8', maxBuffer: 64 << 20 });
const step = (argv = []) => JSON.parse(cli(['step', change, ...argv, '--json']));
const fetchMd = (cmd) => {
  const sub = cmd.startsWith('MEDRA_SUBAGENT=1 ');
  const argv = cmd.replace(/^MEDRA_SUBAGENT=1 /, '').replace(/^medra /, '').match(/"[^"]*"|\S+/g).map((a) => a.replace(/^"|"$/g, ''));
  return cli(argv, sub ? { MEDRA_SUBAGENT: '1' } : {});
};
const gitOut = (...a) => { try { return execFileSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 }); } catch { return ''; } };
const sliceJson = (system, agent, label, argv, env = {}) => add(system, agent, 'tool', label, B(skillCli(argv, env)));
const description = (file) => (fs.readFileSync(file, 'utf8').match(/^description: (.*)$/m) ?? ['', ''])[1];

// Pieces read by both systems at a stage.
const flowFile = (agent, rel) => add('flow', agent, 'instructions', rel, size(P(rel)));
const skillFile = (agent, rel) => add('medra-flow', agent, 'instructions', rel, size(S(rel)));
const both = (agent, kind, label, bytes) => { add('flow', agent, kind, label, bytes); add('medra-flow', agent, kind, label, bytes); };
const doc = (system, agent, rel) => add(system, agent, 'project', rel, size(D(rel)));
const docs = (system, agent, rels) => rels.forEach((r) => doc(system, agent, r));
const tool = (system, agent, label, out) => add(system, agent, 'tool', label, B(out));
const sharedTool = (agent, label, out) => both(agent, 'tool', label, B(out));
const tpl = (system, agent, name) => {
  const f = system === 'flow' ? flowFile : skillFile;
  f(agent, `templates/${name}/guide.md`);
  f(agent, `templates/${name}/template.md`);
};

// ---------------------------------------------------------------- session preload
// What the runtime lists before any command runs: every skill's and agent's description.
for (const s of fs.readdirSync(P('skills'))) add('flow', 'main', 'always', `skills/${s} description`, B(description(P(`skills/${s}/SKILL.md`))));
for (const a of fs.readdirSync(P('agents'))) add('flow', 'main', 'always', `agents/${a} description`, B(description(P(`agents/${a}`))));
add('medra-flow', 'main', 'always', 'SKILL.md description', B(description(S('SKILL.md'))));

// ---------------------------------------------------------------- propose
stage = 'propose';
{
  const env = step();
  tool('flow', 'main', 'step --json', JSON.stringify(env));
  flowFile('main', 'skills/propose/SKILL.md');
  flowFile('main', 'references/conventions.md');
  for (const ptr of env.subagents[0].plugin_pointers) flowFile('main', ptr.replace('${CLAUDE_PLUGIN_ROOT}/', ''));
  tool('flow', 'main', 'step --role author --md', fetchMd(env.subagents[0].fetch_command));
  flowFile('main', 'references/author-edge-cases.md'); // §1 track/security criteria: always evaluated at propose
  tpl('flow', 'main', 'delta');
  tool('flow', 'main', 'index --learnings core', cli(['index', '--learnings', 'core']));

  skillFile('main', 'SKILL.md');
  skillFile('main', 'references/propose.md');
  tpl('medra-flow', 'main', 'proposal');
  tpl('medra-flow', 'main', 'delta');
  sliceJson('medra-flow', 'main', 'index --json', ['index']);
  sliceJson('medra-flow', 'main', 'learnings for core, propose', ['index', '--learnings', 'core', '--stage', 'propose']);
  sharedTool('main', 'status --json', cli(['status', change, '--json']));

  add('flow', 'main', 'project', 'docs/specs/core/spec.md (MODIFIED block source)', size(D('docs/specs/core/spec.md')));
  sliceJson('medra-flow', 'main', 'living spec block CORE-001', ['slice', 'req', 'CORE-001']);
  const gateOut = fx.toPlan();
  sharedTool('main', 'validate --stage proposal', cli(['validate', change, '--stage', 'proposal', '--json']));
  sharedTool('main', 'gate proposal', gateOut.out);
  flowFile('main', 'references/gate.md');
  skillFile('main', 'references/gate.md');
}

// ---------------------------------------------------------------- plan
stage = 'plan';
{
  const env = step();
  tool('flow', 'main', 'step --json', JSON.stringify(env));
  flowFile('main', 'skills/plan/SKILL.md');
  flowFile('main', 'references/conventions.md');
  for (const ptr of env.subagents[0].plugin_pointers) flowFile('main', ptr.replace('${CLAUDE_PLUGIN_ROOT}/', ''));
  tool('flow', 'main', 'step --role author --md', fetchMd(env.subagents[0].fetch_command));
  flowFile('main', 'references/author-edge-cases.md'); // §2 threat-model integration
  both('main', 'project', 'src/processor.js', size(D('src/processor.js')));

  skillFile('main', 'SKILL.md');
  skillFile('main', 'references/plan.md');
  tpl('medra-flow', 'main', 'plan');
  docs('medra-flow', 'main', [`${dir}/proposal.md`, `${dir}/specs/core/spec.md`]);
  sliceJson('medra-flow', 'main', 'constitution ## Articles', ['slice', 'section', 'docs/constitution.md', 'Articles']);
  sliceJson('medra-flow', 'main', 'config: testing', ['slice', 'config', 'testing']);
  sliceJson('medra-flow', 'main', 'learnings for core, plan', ['index', '--learnings', 'core', '--stage', 'plan']);

  fx.draftPlan();
  // Security threat model, a sub-agent in both.
  tool('flow', 'main', 'handoff threat-model', cli(['handoff', change, 'threat-model']));
  flowFile('security', 'agents/security.md');
  flowFile('security', 'handoffs/author-security.md');
  flowFile('security', 'pipelines/security-threat-model.md');
  flowFile('security', 'references/conventions.md');
  flowFile('security', 'references/verify-checklists.md');
  tpl('flow', 'security', 'threat-model');
  tool('flow', 'security', 'context --stage plan --md', cli(['context', change, '--stage', 'plan', '--md']));
  docs('flow', 'security', [`${dir}/proposal.md`, `${dir}/specs/core/spec.md`, `${dir}/plan.md`, 'package.json']);

  skillFile('main', 'references/sub-agents.md');
  skillFile('security', 'references/security-threat-model.md');
  skillFile('security', 'references/security.md');
  tpl('medra-flow', 'security', 'threat-model');
  sliceJson('medra-flow', 'security', 'proposal: Why', ['slice', 'section', `${dir}/proposal.md`, 'Why'], { MEDRA_SUBAGENT: '1' });
  sliceJson('medra-flow', 'security', 'proposal: Scope', ['slice', 'section', `${dir}/proposal.md`, 'Scope'], { MEDRA_SUBAGENT: '1' });
  sliceJson('medra-flow', 'security', 'proposal: Track', ['slice', 'section', `${dir}/proposal.md`, 'Track'], { MEDRA_SUBAGENT: '1' });
  docs('medra-flow', 'security', [`${dir}/specs/core/spec.md`, `${dir}/plan.md`, 'package.json']);
  both('main', 'handoff', 'sub-agent result (estimate)', RESULT_BYTES);

  const gateOut = fx.toTasks();
  both('main', 'project', `${dir}/threat-model.md`, size(D(`${dir}/threat-model.md`)));
  // Cold read of the plan (medra-flow only): runs here — security-relevant, contract present.
  skillFile('reviewer', 'references/plan-check.md');
  tpl('medra-flow', 'reviewer', 'review');
  docs('medra-flow', 'reviewer', [`${dir}/proposal.md`, `${dir}/specs/core/spec.md`, `${dir}/plan.md`, `${dir}/contracts/payload.schema.json`, `${dir}/threat-model.md`, 'src/processor.js']);
  sliceJson('medra-flow', 'reviewer', 'constitution ## Articles', ['slice', 'section', 'docs/constitution.md', 'Articles'], { MEDRA_SUBAGENT: '1' });
  add('medra-flow', 'main', 'handoff', 'cold-read result (estimate)', RESULT_BYTES);
  sharedTool('main', 'validate --stage plan', cli(['validate', change, '--stage', 'plan', '--json']));
  sharedTool('main', 'gate plan', gateOut.out);
  flowFile('main', 'references/gate.md');
  skillFile('main', 'references/gate.md');
}

// ---------------------------------------------------------------- tasks
stage = 'tasks';
{
  const env = step();
  tool('flow', 'main', 'step --json', JSON.stringify(env));
  flowFile('main', 'skills/tasks/SKILL.md');
  flowFile('main', 'references/conventions.md');
  for (const ptr of env.subagents[0].plugin_pointers) flowFile('main', ptr.replace('${CLAUDE_PLUGIN_ROOT}/', ''));
  tool('flow', 'main', 'step --role author --md', fetchMd(env.subagents[0].fetch_command));
  flowFile('main', 'references/author-edge-cases.md'); // §3 M-NN tasks, multi-scenario [TEST] tasks
  docs('flow', 'main', [`${dir}/plan.md`, 'docs/config-flow.yaml']);

  skillFile('main', 'SKILL.md');
  skillFile('main', 'references/tasks.md');
  tpl('medra-flow', 'main', 'tasks');
  sliceJson('medra-flow', 'main', 'plan.md from ## Test Strategy', ['slice', 'section', `${dir}/plan.md`, 'Test Strategy', '--to-end']);
  doc('medra-flow', 'main', `${dir}/specs/core/spec.md`);
  sliceJson('medra-flow', 'main', 'threat-model ## Mitigations', ['slice', 'section', `${dir}/threat-model.md`, 'Mitigations']);
  sliceJson('medra-flow', 'main', 'config: testing', ['slice', 'config', 'testing']);

  const gateOut = fx.toApply();
  sharedTool('main', 'validate --stage tasks', cli(['validate', change, '--stage', 'tasks', '--json']));
  sharedTool('main', 'gate tasks', gateOut.out);
  flowFile('main', 'references/gate.md');
  skillFile('main', 'references/gate.md');
}

// ---------------------------------------------------------------- apply
stage = 'apply';
{
  // medra-flow: inline up to apply.inline_max_tasks (3), else batches of apply.batch_max_tasks (4) to an implementer sub-agent.
  const tasksText = fs.readFileSync(D(`${dir}/tasks.md`), 'utf8');
  const openIds = [...tasksText.matchAll(/^- \[ \] (T\d{3})/gm)].map((m) => m[1]);
  const inline = openIds.length <= 3;
  const skillBatch = {};
  openIds.forEach((id, i) => { skillBatch[id] = inline ? 'main' : `implementer#${Math.floor(i / 4) + 1}`; });

  flowFile('main', 'skills/apply/SKILL.md');
  skillFile('main', 'SKILL.md');
  skillFile('main', 'references/apply.md');
  sharedTool('main', 'status --json', cli(['status', change, '--json']));
  if (inline) skillFile('main', 'references/implementer.md');
  else skillFile('main', 'references/sub-agents.md');
  const seenBatch = new Set();
  let guard = 0;
  let dispatchNo = 0;
  for (;;) {
    const env = step(['--stage', 'apply']);
    tool('flow', 'main', 'step --json', JSON.stringify(env));
    if (env.stage !== 'apply' || !env.subagents?.length || ++guard > 20) break;
    for (const sub of env.subagents) {
      const agent = `implementer#${++dispatchNo}`;
      for (const ptr of sub.plugin_pointers ?? []) add('flow', agent, 'instructions', ptr.replace('${CLAUDE_PLUGIN_ROOT}/', ''), size(resolvePtr(ptr)));
      tool('flow', agent, 'step --role implementer --md', fetchMd(sub.fetch_command));
      for (const id of sub.task_ids ?? [sub.task_id]) {
        const sa = skillBatch[id];
        if (!seenBatch.has(sa)) {
          // A new medra-flow implementer: its brief and the slices it reads, once per batch.
          seenBatch.add(sa);
          const ids = openIds.filter((t) => skillBatch[t] === sa);
          const lines = tasksText.split('\n').filter((l) => ids.some((t) => l.includes(` ${t} `)));
          const reqs = [...new Set(lines.flatMap((l) => [...l.matchAll(/\[([A-Z]+-\d{3})(?:, [A-Z]+-\d{3})*\]/g)].flatMap((m) => m[0].slice(1, -1).split(', '))))];
          const saEnv = sa === 'main' ? {} : { MEDRA_SUBAGENT: '1' };
          if (sa !== 'main') skillFile(sa, 'references/implementer.md');
          sliceJson('medra-flow', sa, `tasks ${ids[0]}–${ids.at(-1)}`, ['slice', 'tasks', change, '--ids', ids.join(',')], saEnv);
          for (const r of reqs) sliceJson('medra-flow', sa, `delta block ${r}`, ['slice', 'req', r, '--change', change], saEnv);
          sliceJson('medra-flow', sa, 'plan.md ## Test Strategy', ['slice', 'section', `${dir}/plan.md`, 'Test Strategy'], saEnv);
          sliceJson('medra-flow', sa, 'learnings for core, apply', ['index', '--learnings', 'core', '--stage', 'apply'], saEnv);
        }
        const line = tasksText.split('\n').find((l) => l.includes(` ${id} `)) ?? '';
        const file = (line.match(/in `([^`]+)`/) ?? [])[1];
        if (file && fs.existsSync(D(file))) {
          add('flow', agent, 'project', file, size(D(file)));
          add('medra-flow', sa, 'project', file, size(D(file)));
        }
        const done = fx.doTask(id).out;
        tool('flow', agent, `task done ${id}`, done);
        tool('medra-flow', sa, `task done ${id}`, done);
        const last = openIds.filter((t) => skillBatch[t] === sa).at(-1);
        if (sa !== 'main' && id === last) {
          add('medra-flow', 'main', 'handoff', `${sa} result (estimate)`, RESULT_BYTES);
          tool('medra-flow', 'main', 'status --json (after batch)', cli(['status', change, '--json']));
        }
      }
      add('flow', 'main', 'handoff', `${agent} result (estimate)`, RESULT_BYTES);
    }
  }
}

// ---------------------------------------------------------------- verify
stage = 'verify';
{
  flowFile('main', 'skills/verify/SKILL.md');
  let env = step(['--stage', 'verify']);
  tool('flow', 'main', 'step --json', JSON.stringify(env));
  for (const cs of env.coordinator_steps ?? []) {
    if (cs.type === 'command') tool('flow', 'main', cs.command.replace(/^medra /, ''), cli(cs.command.replace(/^medra /, '').split(' ').filter(Boolean)));
  }
  if (!env.subagents?.length) { env = step(); tool('flow', 'main', 'step --json', JSON.stringify(env)); }
  for (const sub of env.subagents ?? []) {
    const agent = sub.role;
    flowFile(agent, `agents/${agent}.md`);
    for (const ptr of sub.plugin_pointers ?? []) add('flow', agent, 'instructions', ptr.replace('${CLAUDE_PLUGIN_ROOT}/', ''), size(resolvePtr(ptr)));
    tool('flow', agent, `step --role ${agent} --md`, fetchMd(sub.fetch_command));
    if (agent === 'reviewer') tpl('flow', agent, 'review');
    if (agent === 'security') {
      flowFile(agent, 'references/verify-checklists.md');
      tpl('flow', agent, 'security-report');
      docs('flow', agent, [`${dir}/proposal.md`, `${dir}/threat-model.md`]);
    }
    add('flow', 'main', 'handoff', `${agent} result (estimate)`, RESULT_BYTES);
  }

  skillFile('main', 'SKILL.md');
  skillFile('main', 'references/verify.md');
  skillFile('main', 'references/sub-agents.md');
  sharedTool('main', 'status --json', cli(['status', change, '--json']));
  tool('medra-flow', 'main', 'validate --stage tasks', cli(['validate', change, '--stage', 'tasks', '--json']));
  tool('medra-flow', 'main', 'suite', cli(['suite', change, '--json']));
  tool('medra-flow', 'main', 'archive --dry-run', cli(['archive', change, '--dry-run', '--json']));
  const diffStat = gitOut('diff', '--stat', fx.base, '--', '.', ':(exclude)docs');
  const diffAll = gitOut('diff', fx.base, '--', '.', ':(exclude)docs') + gitOut('ls-files', '--others', '--exclude-standard', '--', 'src', 'test').split('\n').filter(Boolean).map((f) => fs.readFileSync(D(f), 'utf8')).join('\n');
  const diffSrc = gitOut('diff', fx.base, '--', 'src') + gitOut('ls-files', '--others', '--exclude-standard', '--', 'src').split('\n').filter(Boolean).map((f) => fs.readFileSync(D(f), 'utf8')).join('\n');
  const coverage = cli(['coverage', change, '--json']);
  skillFile('reviewer', 'references/reviewer-check.md');
  tpl('medra-flow', 'reviewer', 'review');
  docs('medra-flow', 'reviewer', [`${dir}/proposal.md`, `${dir}/specs/core/spec.md`, `${dir}/plan.md`, `${dir}/tasks.md`]);
  sliceJson('medra-flow', 'reviewer', 'constitution ## Articles', ['slice', 'section', 'docs/constitution.md', 'Articles'], { MEDRA_SUBAGENT: '1' });
  tool('medra-flow', 'reviewer', 'git diff --stat', diffStat);
  tool('medra-flow', 'reviewer', 'git diff (code + tests)', diffAll);
  tool('medra-flow', 'reviewer', 'coverage --json', coverage);
  skillFile('security', 'references/security-audit.md');
  skillFile('security', 'references/security.md');
  tpl('medra-flow', 'security', 'security-report');
  sliceJson('medra-flow', 'security', 'proposal: Track', ['slice', 'section', `${dir}/proposal.md`, 'Track'], { MEDRA_SUBAGENT: '1' });
  doc('medra-flow', 'security', `${dir}/threat-model.md`);
  tool('medra-flow', 'security', 'git diff --stat', diffStat);
  tool('medra-flow', 'security', 'git diff (src)', diffSrc);
  both('main', 'handoff', 'reviewer result (estimate)', RESULT_BYTES);
  add('medra-flow', 'main', 'handoff', 'security result (estimate)', RESULT_BYTES);

  // Reports land, the verdict is recorded, the gate is approved (same in both).
  const today = new Date().toISOString().slice(0, 10);
  const report = (stageName, counts) => `# Review: ${change} — ${stageName}\n\n**Stage:** ${stageName}\n**Verdict:** pass\n**Counts:** ${counts}\n**Reviewer:** ${stageName === 'security' ? 'security' : 'reviewer'} agent\n**Date:** ${today}\n\n## Summary\n\nEvery requirement is met with red and green evidence.\n\n## Findings\n\nNone.\n\n## Coverage\n\n| Requirement | Evidence | Status |\n|---|---|---|\n| CORE-001 | test/processor.test.js | met |\n| CORE-003 | test/schema.test.js | met |\n`;
  fs.mkdirSync(D(`${dir}/reviews`), { recursive: true });
  fs.writeFileSync(D(`${dir}/reviews/${today}-verify-agent-r1.md`), report('verify', 'critical 0 · major 0 · minor 0'));
  fs.writeFileSync(D(`${dir}/reviews/${today}-security-agent-r1.md`), report('security', 'critical 0 · high 0 · medium 0 · low 0 · info 0'));
  sharedTool('main', 'review --report', cli(['review', change, '--report', `${dir}/reviews/${today}-verify-agent-r1.md`, '--by', 'reviewer agent', '--json']));
  sharedTool('main', 'coverage --json', coverage);
  sharedTool('main', 'gate verify', cli(['gate', change, 'verify', '--approve', '--by', 'bench', '--json']));
  flowFile('main', 'references/gate.md');
  skillFile('main', 'references/gate.md');
}

// ---------------------------------------------------------------- archive
stage = 'archive';
{
  flowFile('main', 'skills/archive/SKILL.md');
  const env = step(['--stage', 'archive']);
  tool('flow', 'main', 'step --json', JSON.stringify(env));
  const reviews = fs.readdirSync(D(`${dir}/reviews`)).map((f) => `${dir}/reviews/${f}`);
  for (const sub of env.subagents ?? []) {
    const agent = sub.role === 'author' && env.action !== 'inline' ? 'author' : 'main';
    for (const ptr of sub.plugin_pointers ?? []) add('flow', agent, 'instructions', ptr.replace('${CLAUDE_PLUGIN_ROOT}/', ''), size(resolvePtr(ptr)));
    if (sub.fetch_command) tool('flow', agent, `step --role ${sub.role} --md`, fetchMd(sub.fetch_command));
    flowFile(agent, 'templates/learnings/guide.md');
    docs('flow', agent, [...reviews, `${dir}/.medra.yaml`, 'docs/learnings.md']);
    tool('flow', agent, 'learn status', cli(['learn', 'status', '--json']));
    tool('flow', agent, 'learn candidates', cli(['learn', 'candidates', '--json']));
    if (agent !== 'main') add('flow', 'main', 'handoff', 'sub-agent result (estimate)', RESULT_BYTES);
  }
  skillFile('main', 'SKILL.md');
  skillFile('main', 'references/archive.md');
  skillFile('main', 'references/sub-agents.md');
  const dry = cli(['archive', change, '--dry-run', '--json']);
  const real = cli(['archive', change, '--json']);
  const archivedRel = JSON.parse(real).archived_path ?? dir;
  const archivedReviews = fs.readdirSync(D(`${archivedRel}/reviews`)).map((f) => `${archivedRel}/reviews/${f}`);
  skillFile('harvest', 'references/archive-harvest.md');
  skillFile('harvest', 'templates/learnings/guide.md');
  docs('medra-flow', 'harvest', archivedReviews);
  sliceJson('medra-flow', 'harvest', '.medra.yaml: slice state', ['slice', 'state', JSON.parse(real).archived_path ?? change], { MEDRA_SUBAGENT: '1' });
  sliceJson('medra-flow', 'harvest', 'learnings ## Active', ['slice', 'section', 'docs/learnings.md', 'Active'], { MEDRA_SUBAGENT: '1' });
  tool('medra-flow', 'harvest', 'learn status', cli(['learn', 'status', '--json']));
  tool('medra-flow', 'harvest', 'learn candidates', cli(['learn', 'candidates', '--json']));
  add('medra-flow', 'main', 'handoff', 'harvest result (estimate)', RESULT_BYTES);
  const agentForArchive = (env.subagents ?? []).some((s) => s.role === 'author') && env.action !== 'inline' ? 'author' : 'main';
  tool('flow', agentForArchive, 'archive --dry-run + archive', dry + real);
  tool('medra-flow', 'main', 'archive --dry-run + archive', dry + real);
  sharedTool('main', 'validate --project specs', cli(['validate', '--project', 'specs', '--json']));
}

// ---------------------------------------------------------------- report
const STAGES = ['session', 'propose', 'plan', 'tasks', 'apply', 'verify', 'archive'];
const SYSTEMS = ['flow', 'medra-flow'];
const sum = (f) => rows.filter(f).reduce((n, r) => n + r.bytes, 0);
const kb = (n) => (n / 1024).toFixed(1);
const tok = (n) => `${(n / 4 / 1000).toFixed(1)}k`;
const pct = (a, b) => (b ? `${a >= b ? '+' : ''}${(((a - b) / b) * 100).toFixed(0)}%` : '—');
const agentsOf = (sys, st) => [...new Set(rows.filter((r) => r.system === sys && r.stage === st).map((r) => r.agent))];

const out = [];
const line = (s = '') => out.push(s);
line(`# Context benchmark — flow ${FLOW_VERSION} vs medra-flow`);
line();
line(`Fixture${LARGE ? ' (large: 30-requirement living specs, 7-article constitution, 12-decision plan, 8-threat model, 10 active lessons)' : ''}: one full-track, security-relevant change — 2 capabilities, 1 delta (1 ADDED, 1 MODIFIED, 5 scenarios), contract, threat model, 8 tasks in a dependency chain, ~${CODE_KB} KB of code and tests. Bytes that enter each agent's context; tokens ≈ bytes / 4. Generated by \`bench/context.mjs\`.`);
line();
line('## Per stage — everything that enters any context');
line();
line('| Stage | flow main | flow sub-agents | **flow total** | medra-flow main | medra-flow sub-agents | **medra-flow total** | Δ total |');
line('|---|---:|---:|---:|---:|---:|---:|---:|');
const totals = {};
for (const st of STAGES) {
  const cells = SYSTEMS.map((sys) => {
    const main = sum((r) => r.system === sys && r.stage === st && r.agent === 'main');
    const subs = sum((r) => r.system === sys && r.stage === st && r.agent !== 'main');
    totals[sys] = (totals[sys] ?? 0) + main + subs;
    return { main, subs, all: main + subs };
  });
  line(`| ${st} | ${kb(cells[0].main)} KB | ${kb(cells[0].subs)} KB | **${kb(cells[0].all)} KB** | ${kb(cells[1].main)} KB | ${kb(cells[1].subs)} KB | **${kb(cells[1].all)} KB** | ${pct(cells[1].all, cells[0].all)} |`);
}
line(`| **whole change** | | | **${kb(totals.flow)} KB (${tok(totals.flow)} tok)** | | | **${kb(totals['medra-flow'])} KB (${tok(totals['medra-flow'])} tok)** | ${pct(totals['medra-flow'], totals.flow)} |`);
line();

line('## Main session — what accumulates if the whole change runs in one session');
line();
line('This is what pushes a session toward compaction. Sub-agent contexts are thrown away; only their answers come back.');
line();
line('- **Command per stage:** `/medra:propose`, `/medra:plan`… vs `/medra-flow` invoked again for each phase; each stage reloads its instructions.');
line('- **Continuous run:** `/medra:run` vs one `/medra-flow` that goes phase after phase; each instruction file enters the session once (flow loads `skills/run/SKILL.md` instead of the stage skills).');
line();
line('| Stage | flow, per stage | medra-flow, per stage | flow, continuous | medra-flow, continuous |');
line('|---|---:|---:|---:|---:|');
const cum = { flow: 0, 'medra-flow': 0 };
const cont = { flow: 0, 'medra-flow': 0 };
const seen = { flow: new Set(), 'medra-flow': new Set() };
for (const st of STAGES) {
  for (const sys of SYSTEMS) {
    const mainRows = rows.filter((r) => r.system === sys && r.stage === st && r.agent === 'main');
    cum[sys] += mainRows.reduce((n, r) => n + r.bytes, 0);
    for (const r of mainRows) {
      let label = r.label;
      let bytes = r.bytes;
      if (r.kind === 'instructions' && sys === 'flow' && /^skills\/[a-z]+\/SKILL\.md$/.test(label)) { label = 'skills/run/SKILL.md'; bytes = size(P(label)); }
      if (r.kind === 'instructions' || r.kind === 'always') {
        if (seen[sys].has(label)) continue;
        seen[sys].add(label);
      }
      cont[sys] += bytes;
    }
  }
  line(`| ${st} | ${kb(cum.flow)} KB (${tok(cum.flow)}) | ${kb(cum['medra-flow'])} KB (${tok(cum['medra-flow'])}) | ${kb(cont.flow)} KB (${tok(cont.flow)}) | ${kb(cont['medra-flow'])} KB (${tok(cont['medra-flow'])}) |`);
}
line();

line('## Largest single context per stage (the agent closest to its window)');
line();
line('| Stage | flow: agent → KB | medra-flow: agent → KB |');
line('|---|---|---|');
for (const st of STAGES.slice(1)) {
  const peak = (sys) => agentsOf(sys, st).map((a) => [a, sum((r) => r.system === sys && r.stage === st && r.agent === a)]).sort((x, y) => y[1] - x[1])[0] ?? ['—', 0];
  const [fa, fb] = peak('flow');
  const [sa, sb] = peak('medra-flow');
  line(`| ${st} | ${fa} → ${kb(fb)} | ${sa} → ${kb(sb)} |`);
}
line();

line('## By kind — whole change');
line();
line('| Kind | flow | medra-flow | Δ |');
line('|---|---:|---:|---:|');
for (const kind of ['always', 'instructions', 'project', 'tool', 'handoff']) {
  const f = sum((r) => r.system === 'flow' && r.kind === kind);
  const s = sum((r) => r.system === 'medra-flow' && r.kind === kind);
  line(`| ${kind} | ${kb(f)} KB | ${kb(s)} KB | ${pct(s, f)} |`);
}
line();
line('`always` = descriptions listed at session start · `instructions` = skill, pipelines, references, agent files, templates · `project` = docs and code read · `tool` = CLI / engine / git output (flow `step` packs included) · `handoff` = sub-agent answers (estimated).');
line();

if (TLC && fs.existsSync(path.join(TLC, 'SKILL.md'))) {
  const t = (rel) => size(path.join(TLC, rel));
  const phases = [
    ['always (description)', B(description(path.join(TLC, 'SKILL.md'))), B(description(S('SKILL.md')))],
    ['router (SKILL.md)', t('SKILL.md'), size(S('SKILL.md'))],
    ['specify / propose', t('references/specify.md') + t('references/discuss.md'), size(S('references/propose.md')) + size(S('references/gate.md'))],
    ['design / plan', t('references/design.md') + t('references/review.md'), size(S('references/plan.md')) + size(S('references/gate.md')) + size(S('references/sub-agents.md'))],
    ['tasks', t('references/tasks.md'), size(S('references/tasks.md')) + size(S('references/gate.md'))],
    ['execute / apply', t('references/implement.md') + t('references/coding-principles.md'), size(S('references/apply.md')) + size(S('references/implementer.md'))],
    ['verify (sub-agent brief)', t('references/validate.md') + t('references/sub-agents.md'), size(S('references/reviewer-check.md')) + size(S('references/verify.md')) + size(S('references/sub-agents.md'))],
    ['memory / resume', t('references/memory.md') + t('references/lessons.md'), size(S('references/resume.md')) + size(S('references/archive.md'))],
  ];
  line('## Instruction footprint vs tlc-spec-driven (instructions only, no project data)');
  line();
  line('Different document formats, so only the instruction files compare. Templates excluded on both sides.');
  line();
  line('| Phase | tlc-spec-driven | medra-flow |');
  line('|---|---:|---:|');
  let tt = 0; let ts = 0;
  for (const [name, a, b] of phases) { tt += a; ts += b; line(`| ${name} | ${kb(a)} KB | ${kb(b)} KB |`); }
  line(`| **total** | **${kb(tt)} KB** | **${kb(ts)} KB** |`);
  line();
}

line('## Detail');
line();
for (const st of STAGES) {
  line(`<details><summary>${st}</summary>`);
  line();
  line('| System | Agent | Kind | Item | Bytes |');
  line('|---|---|---|---|---:|');
  for (const r of rows.filter((x) => x.stage === st)) line(`| ${r.system} | ${r.agent} | ${r.kind} | ${r.label} | ${r.bytes} |`);
  line();
  line('</details>');
  line();
}

const text = `${out.join('\n')}\n`;
if (OUT) {
  fs.mkdirSync(path.dirname(path.resolve(ROOT, OUT)), { recursive: true });
  fs.writeFileSync(path.resolve(ROOT, OUT), text);
}
process.stdout.write(text);
fs.rmSync(root, { recursive: true, force: true });
