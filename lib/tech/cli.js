// CLI for `medra-skills tech | stack | profile`. Loaded lazily by bin/medra-skills.js.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { searchTechnologies, loadTechnologies, findTechnology, candidatesFor } from './registry/catalog.js';
import { addSource, getSource, listSourceSkills, loadSources, removeSource } from './registry/sources.js';
import { CliError, EXIT, globalHome, projectHome, table } from './util.js';
import { prepareSkill, scannerSetup } from './install/prepare.js';
import { loadPolicy } from './security/policy.js';
import { assessSkill } from './security/validate.js';
import { ADAPTERS, selectAgents } from './adapters/index.js';
import { recordApproval } from './security/audit.js';

export const HELP = `medra-skills tech <command>   (experimental) technology skills from external sources

  sources list                         Sources: built-in, global, project
  sources add <id> --git <url> | --local <dir> [--glob <g>]… [--global] [--trust community|private]
  sources remove <id> [--global]
  sources show <id> [--ref <ref>]      Skills a source offers at a commit (fetches with git)
  list                                 Technologies in the catalog and their coverage
  search <query>                       Search technologies by name, alias or category
  info <tech | source/skill | source:path> [--ref <ref>]
  scan <spec>… | --installed [--global] [--security standard|strict|custom] [--yes]
                                       Validate without installing: own checks + scanner + policy
  approve <spec> --reason "<text>"     Approve a skill whose policy result is "needs approval"
                                       (bound to its content hash; any change needs a new approval)
  doctor [--security]                  Scanner, git and policy status

  add <spec>… --agent <a>[,<a>] | --all-agents [--global] [--with-deps] [--security <p>] [--force] [--yes]
                                       Plan, validate and install (agents: claude, kiro, antigravity, copilot, cursor)
  update [<skill>…] [--global] [--yes] Move installed skills to the latest commit of their source (re-validated)
  remove <skill>… [--global] [--force] Remove skills this tool installed
  install [--global] [--yes]           Reproduce the lockfile exactly (pinned commits, hash-checked)
  installed [--global]                 Installed technology skills and their on-disk state
  rules <spec> | --agents-md | --project-rules [--agent <a>]
                                       Rules found in a skill, AGENTS.md, or every agent instruction file

  Rule conflicts: add/update/install refuse a skill whose rules contradict AGENTS.md, the target agents'
  own instruction files (CLAUDE.md, .claude/rules, .cursor/rules, .kiro/steering, .agents/rules, GEMINI.md,
  .github/copilot-instructions.md, .github/instructions; project and personal) or a skill they already load.
  --resolve-agents-md removes conflicting AGENTS.md sentences; --resolve-rule-files does it in any project
  instruction file (backups kept; personal files are never edited); --ignore-rule-conflicts installs anyway (audited).

  <spec> = <technology> | <source>/<skill> | <source>:<path>
  Security scanner: Cisco AI Defense skill-scanner (open source, runs locally; pipx install cisco-ai-skill-scanner).

Common: --dir <project>  --json`;

const BOOL = new Set(['json', 'global', 'project', 'yes', 'force', 'all-agents', 'help', 'with-deps', 'installed', 'resolve-agents-md', 'resolve-rule-files', 'ignore-rule-conflicts', 'agents-md', 'project-rules']);
const VALUE = new Set(['dir', 'git', 'local', 'glob', 'trust', 'ref', 'agent', 'security', 'reason', 'owner', 'license', 'tech', 'name', 'description', 'min-confidence']);
const MULTI = new Set(['glob']);

export function parse(argv) {
  const a = { _: [], f: {} };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === '--') { a._.push(...argv.slice(i + 1)); break; }
    if (x === '-h') { a.f.help = true; continue; }
    if (x === '-y') { a.f.yes = true; continue; }
    if (!x.startsWith('--')) {
      if (x.startsWith('-') && x.length > 1) throw new CliError(EXIT.USAGE, `unknown option: ${x}`);
      a._.push(x);
      continue;
    }
    const eq = x.indexOf('=');
    const k = eq >= 0 ? x.slice(2, eq) : x.slice(2);
    if (BOOL.has(k)) {
      if (eq >= 0) throw new CliError(EXIT.USAGE, `--${k} does not take a value`);
      a.f[k] = true;
    } else if (VALUE.has(k)) {
      let v;
      if (eq >= 0) v = x.slice(eq + 1);
      else if (i + 1 < argv.length) v = argv[++i];
      else throw new CliError(EXIT.USAGE, `--${k} needs a value`);
      if (MULTI.has(k)) (a.f[k] ??= []).push(v);
      else a.f[k] = v;
    } else {
      throw new CliError(EXIT.USAGE, `unknown option: --${k}`);
    }
  }
  return a;
}

const execGitVersion = () => execFileSync('git', ['--version'], { stdio: 'ignore' });

function ctxOf(f) {
  return { projectRoot: path.resolve(f.dir ?? process.cwd()), env: process.env };
}

function emit(io, f, data, text) {
  io.out.write(f.json ? `${JSON.stringify({ ok: true, ...data })}\n` : `${text}\n`);
}

function cmdSources(args, io) {
  const [sub = 'list', id] = args._.slice(2);
  const f = args.f;
  const ctx = ctxOf(f);
  if (sub === 'list') {
    const { sources, conflicts } = loadSources(ctx);
    const rows = [...sources.values()].map((s) => [s.id, s.type, s.trust, s.scope, s.url ?? s.path, s.verified_at ?? '']);
    const extra = conflicts.length ? `\n\nignored (id already defined): ${conflicts.map((c) => `${c.id} in ${c.scope}`).join(', ')}` : '';
    emit(io, f, { sources: [...sources.values()], conflicts }, table(rows, ['ID', 'TYPE', 'TRUST', 'SCOPE', 'LOCATION', 'VERIFIED']) + extra);
    return EXIT.OK;
  }
  if (sub === 'add') {
    if (!id) throw new CliError(EXIT.USAGE, 'sources add needs an id');
    if (!!f.git === !!f.local) throw new CliError(EXIT.USAGE, 'sources add needs exactly one of --git <url> or --local <dir>');
    const def = f.git ? { id, type: 'git', url: f.git } : { id, type: 'local', path: f.local };
    Object.assign(def, { skill_globs: f.glob, trust: f.trust, owner: f.owner, license: f.license });
    const s = addSource(def, { ...ctx, scope: f.global ? 'global' : 'project' });
    emit(io, f, { source: s }, `added source ${s.id} (${s.type}, trust ${s.trust}, ${s.scope})`);
    return EXIT.OK;
  }
  if (sub === 'remove') {
    if (!id) throw new CliError(EXIT.USAGE, 'sources remove needs an id');
    removeSource(id, { ...ctx, scope: f.global ? 'global' : 'project' });
    emit(io, f, { removed: id }, `removed source ${id}`);
    return EXIT.OK;
  }
  if (sub === 'show') {
    if (!id) throw new CliError(EXIT.USAGE, 'sources show needs an id');
    const s = getSource(id, ctx);
    const { revision, skills } = listSourceSkills(s, { env: ctx.env, ref: f.ref });
    const rows = skills.map((k) => [k.name, k.path, k.valid ? (k.warnings.length ? 'ok (installed as name)' : 'ok') : `invalid: ${k.problems.join('; ')}`]);
    emit(io, f, { source: s.id, revision, skills }, `${s.id} @ ${revision} — ${skills.length} skill(s)\n${table(rows, ['NAME', 'PATH', 'FORMAT'])}`);
    return EXIT.OK;
  }
  throw new CliError(EXIT.USAGE, `unknown sources command: ${sub}`);
}

function cmdList(args, io) {
  const techs = loadTechnologies(ctxOf(args.f));
  const all = [...techs.values()].sort((a, b) => a.category.localeCompare(b.category) || a.priority - b.priority || a.id.localeCompare(b.id));
  const rows = all.map((t) => [t.category, t.id, t.name, `P${t.priority}`, t.skills.length ? `${t.skills.length} skill(s)` : 'no vetted skill yet']);
  const covered = all.filter((t) => t.skills.length).length;
  emit(io, args.f, { technologies: all }, `${table(rows, ['CATEGORY', 'ID', 'NAME', 'PRIORITY', 'COVERAGE'])}\n\n${covered}/${all.length} technologies have at least one vetted skill.`);
  return EXIT.OK;
}

function cmdSearch(args, io) {
  const q = args._.slice(2).join(' ');
  if (!q) throw new CliError(EXIT.USAGE, 'search needs a query');
  const ctx = ctxOf(args.f);
  const hits = searchTechnologies(q, loadTechnologies(ctx));
  const rows = hits.map((t) => [t.id, t.name, t.category, t.skills.length ? t.skills.map((s) => `${s.source}/${path.posix.basename(s.path)}`).join(', ') : '—']);
  emit(io, args.f, { query: q, technologies: hits }, hits.length ? table(rows, ['ID', 'NAME', 'CATEGORY', 'SKILLS']) : `no technology matches "${q}"`);
  return EXIT.OK;
}

function cmdInfo(args, io) {
  const spec = args._[2];
  if (!spec) throw new CliError(EXIT.USAGE, 'info needs a technology or <source>/<skill>');
  const ctx = ctxOf(args.f);
  const techs = loadTechnologies(ctx);
  const { sources } = loadSources(ctx);
  const tech = spec.includes('/') || spec.includes(':') ? null : findTechnology(spec, techs);
  if (tech) {
    const cands = candidatesFor(tech.id, techs, sources);
    const lines = [`${tech.name} (${tech.id}) — ${tech.category}, priority P${tech.priority}`,
      tech.aliases.length ? `aliases: ${tech.aliases.join(', ')}` : null,
      tech.related.length ? `related: ${tech.related.join(', ')}` : null,
      cands.length ? `\n${table(cands.map((c) => [`${c.source}/${c.name}`, c.trust ?? 'unknown source', c.path]), ['SKILL', 'TRUST', 'PATH'])}` : 'no vetted skill yet for this technology',
    ].filter(Boolean);
    emit(io, args.f, { technology: tech, candidates: cands }, lines.join('\n'));
    return EXIT.OK;
  }
  return import('./registry/resolve.js').then(({ resolveSpec }) => {
    const { refs } = resolveSpec(spec, { techs, sources, env: ctx.env, ref: args.f.ref });
    const ref = refs[0];
    const source = sources.get(ref.source);
    const { revision, skills } = listSourceSkills(source, { env: ctx.env, ref: args.f.ref });
    const meta = skills.find((s) => s.path === ref.path);
    if (!meta) throw new CliError(EXIT.REFUSED, `${ref.source}:${ref.path} has no SKILL.md at ${revision}`);
    const usedBy = [...techs.values()].filter((t) => t.skills.some((s) => s.source === ref.source && s.path === ref.path)).map((t) => t.id);
    const lines = [
      `${meta.name} — ${source.id}:${meta.path}`, `source:      ${source.url ?? source.path} (trust ${source.trust}, ${source.owner ?? 'owner unknown'})`,
      `revision:    ${revision}`, `license:     ${meta.license ?? source.license ?? 'unknown'}`,
      meta.declared_version ? `version:     ${meta.declared_version} (declared; pin is the commit)` : null,
      usedBy.length ? `technologies: ${usedBy.join(', ')}` : null,
      `format:      ${meta.valid ? 'valid Agent Skill' : `invalid — ${meta.problems.join('; ')}`}`, '', meta.description,
    ].filter((l) => l !== null);
    emit(io, args.f, { skill: { ...meta, source: source.id, revision, technologies: usedBy } }, lines.join('\n'));
    return EXIT.OK;
  });
}

const SEV_ORDER = ['critical', 'high', 'medium', 'unknown', 'low', 'info'];

function stateDirOf(f, ctx) {
  return f.global ? globalHome(ctx.env) : projectHome(ctx.projectRoot);
}

function resolveRefs(specs, ctx, f) {
  return import('./registry/resolve.js').then(({ resolveSpec }) => {
    const techs = loadTechnologies(ctx);
    const { sources } = loadSources(ctx);
    const refs = [];
    for (const spec of specs) {
      const r = resolveSpec(spec, { techs, sources, env: ctx.env, ref: f.ref });
      if (!r.refs.length) throw new CliError(EXIT.REFUSED, `${spec}: no vetted skill for this technology yet`);
      refs.push(...r.refs.map((x) => ({ ...x, ref: f.ref })));
    }
    return { refs, sources };
  });
}

export function formatAssessment(a) {
  const lines = [`${a.name}  ${a.source}  ${a.content_hash.slice(0, 19)}…  license ${a.license.id ?? 'unknown'} (${a.license.basis})`];
  for (const s of a.scanners) lines.push(`  scanner ${s.scanner} ${s.scanner_version ?? ''}: ${s.status}${s.reason ? ` — ${s.reason}` : ''}`);
  if (!a.scanners.length) lines.push('  scanner: none configured');
  const shown = [...a.findings].sort((x, y) => SEV_ORDER.indexOf(x.severity) - SEV_ORDER.indexOf(y.severity));
  for (const fnd of shown.slice(0, 25)) {
    lines.push(`  ${fnd.severity.padEnd(8)} ${fnd.source === 'static' ? '' : `${fnd.source}:`}${fnd.rule}${fnd.file ? ` ${fnd.file}${fnd.line ? `:${fnd.line}` : ''}` : ''} — ${fnd.message}${fnd.scanner_severity ? ` [scanner: ${fnd.scanner_severity}; re-rated: ${fnd.rerated}]` : ''}`);
  }
  if (shown.length > 25) lines.push(`  … ${shown.length - 25} more (see --json)`);
  const label = { allow: 'ALLOWED', approve: 'NEEDS APPROVAL', block: 'BLOCKED' }[a.decision.outcome];
  lines.push(`  → ${label}${a.decision.basis !== 'policy' ? ` (${a.decision.basis})` : ''}${a.decision.outcome !== 'allow' ? `: ${a.decision.reasons.filter((r) => r.outcome !== 'allow').map((r) => r.why).join('; ')}` : ''}`);
  return lines.join('\n');
}

const exitFor = (outcomes) => (outcomes.includes('block') ? EXIT.REFUSED : outcomes.includes('approve') ? EXIT.NEEDS_APPROVAL : EXIT.OK);
const publicAssessment = ({ files, staged, ...rest }) => rest;

async function assessSpecs(args, io, { approveReason } = {}) {
  const f = args.f;
  const specs = args._.slice(2);
  const ctx = ctxOf(f);
  let refs;
  let sources;
  if (f.installed) {
    if (specs.length) throw new CliError(EXIT.USAGE, 'use either <spec>… or --installed');
    const { readLock } = await import('./install/lockfile.js');
    ({ sources } = loadSources(ctx));
    refs = Object.values(readLock(scopeOf(f), ctx).skills).map((e) => ({ source: e.source, path: e.path, name: e.name, ref: e.revision }));
    if (!refs.length) { emit(io, f, { results: [] }, 'no technology skills installed'); return EXIT.OK; }
  } else {
    if (!specs.length) throw new CliError(EXIT.USAGE, `${args._[1]} needs at least one <spec>${args._[1] === 'scan' ? ' or --installed' : ''}`);
    ({ refs, sources } = await resolveRefs(specs, ctx, f));
  }
  const { policy, notes } = loadPolicy({ requested: f.security, ...ctx });
  const { scanners, consent } = scannerSetup(ctx.env, { yes: f.yes });
  const stateDir = stateDirOf(f, ctx);
  const results = [];
  for (const ref of refs) {
    const p = prepareSkill(ref, { sources, env: ctx.env });
    let a = assessSkill({ name: p.name, files: p.files, source: p.source, ref: `${p.source.id}:${p.path}@${p.revision}` }, { policy, stateDir, env: ctx.env, scanners, consent });
    if (approveReason !== undefined) {
      if (a.decision.outcome === 'block') throw new CliError(EXIT.REFUSED, `${p.name} is blocked by policy ${policy.name}; only an admin policy exception can allow it\n${formatAssessment(a)}`);
      if (a.decision.outcome === 'allow') { results.push({ ...publicAssessment(a), approval_needed: false }); continue; }
      const approval = recordApproval(globalHome(ctx.env), { skill: p.name, contentHash: a.content_hash, reason: approveReason, policy, assessmentRef: a.report_refs[0], findingsSummary: a.findings_summary });
      a = { ...a, approval, decision: { ...a.decision, outcome: 'allow', basis: 'approval' } };
    }
    results.push(publicAssessment(a));
  }
  const text = [...notes.map((n) => `note: ${n}`), `policy: ${policy.name}${policy.admin ? ' (admin)' : ''}`, ...results.map(formatAssessment)].join('\n');
  emit(io, f, { policy: policy.name, notes, results }, text);
  return exitFor(results.map((r) => r.decision.outcome));
}

function cmdScan(args, io) {
  return assessSpecs(args, io);
}

function cmdApprove(args, io) {
  if (!args.f.reason) throw new CliError(EXIT.USAGE, 'approve needs --reason "<why this is acceptable>"');
  return assessSpecs(args, io, { approveReason: args.f.reason });
}

function cmdDoctor(args, io) {
  const f = args.f;
  const ctx = ctxOf(f);
  const { config, scanners } = scannerSetup(ctx.env, { yes: false });
  const { policy, notes } = loadPolicy({ requested: f.security, ...ctx });
  const checks = [];
  for (const s of scanners) {
    const h = s.healthy();
    checks.push({ check: `scanner ${s.id}`, ok: h.ok, detail: h.ok ? `v${h.version} (${s.command.join(' ')})` : h.reason });
    if (s.remote) checks.push({ check: `consent ${s.id}`, ok: !!config.security.consent?.[s.id]?.accepted, detail: config.security.consent?.[s.id]?.at ?? `not given — ${s.transmits}` });
  }
  if (!scanners.length) checks.push({ check: 'scanner', ok: false, detail: 'none configured: external skills are blocked unless an admin policy allows it' });
  checks.push({ check: 'policy', ok: true, detail: `${policy.name}${policy.admin ? ' (admin file)' : ''}${notes.length ? `; ${notes.join('; ')}` : ''}` });
  let gitOk = true;
  try { execGitVersion(); } catch { gitOk = false; }
  checks.push({ check: 'git', ok: gitOk, detail: gitOk ? 'found' : 'not found: git sources unavailable (local sources still work)' });
  const ok = checks.every((c) => c.ok || c.check === 'policy');
  emit(io, f, { healthy: ok, checks }, checks.map((c) => `${c.ok ? 'ok  ' : 'FAIL'}  ${c.check.padEnd(28)} ${c.detail}`).join('\n'));
  return ok ? EXIT.OK : EXIT.REFUSED;
}

function scopeOf(f) {
  if (f.global && f.project) throw new CliError(EXIT.USAGE, 'use --global or --project, not both');
  return f.global ? 'global' : 'project';
}

function formatPlan(plan, ctx, extra = {}) {
  const rel = (d) => (plan.scope === 'global' ? d : path.relative(ctx.projectRoot, d) || '.');
  const lines = [`plan (${plan.scope}) for ${plan.agents.join(', ')}:`];
  for (const s of plan.skills) {
    const p = s.prepared;
    lines.push(`  ${p.name}  ${p.source.id}:${p.path} @ ${p.revision.slice(0, 12)}  (trust ${p.source.trust})${s.tech ? `  [${s.tech}]` : ''}${s.dependency ? '  (dependency)' : ''}`);
    for (const a of s.actions) lines.push(`      ${a.action.padEnd(9)} ${rel(path.join(a.dir, p.name))}${a.reason ? ` — ${a.reason}` : ''}`);
  }
  if (extra.related?.length) lines.push(`  related technologies not included: ${extra.related.join(', ')} (add --with-deps)`);
  if (extra.cycles?.length) lines.push(`  dependency cycles (deduplicated): ${extra.cycles.map((c) => c.join(' → ')).join('; ')}`);
  for (const w of plan.warnings) lines.push(`  warning: ${w}`);
  for (const e of plan.errors) lines.push(`  ERROR: ${e}`);
  if (plan.instructionFiles?.length) lines.push(`  rule checks against: ${plan.instructionFiles.map((x) => x.display).join(', ')} and the skills these agents load`);
  if (plan.ruleConflicts?.length) lines.push(`  rule conflicts: ${plan.ruleConflicts.length} (see \`medra-skills tech rules\`)`);
  if (extra.scanners?.length) lines.push(`  security: policy ${extra.policy}; ${extra.scanners.map((x) => `${x.id} — ${x.transmits}`).join('; ')}`);
  else lines.push(`  security: policy ${extra.policy}; no external scanner configured (external skills will be blocked unless an admin policy allows it)`);
  return lines.join('\n');
}

async function runPlans(groups, args, io, extra = {}) {
  const f = args.f;
  const ctx = ctxOf(f);
  const { buildPlan, executePlan } = await import('./install/engine.js');
  const { policy } = loadPolicy({ requested: f.security, ...ctx });
  const { scanners, consent } = scannerSetup(ctx.env, { yes: f.yes });
  const { sources } = loadSources(ctx);
  const plans = groups.map((g) => {
    const plan = buildPlan(g.items, { agents: g.agents, scope: g.scope, ctx, sources, force: f.force, rules: { resolveAgentsMd: f['resolve-agents-md'], resolveRuleFiles: f['resolve-rule-files'], ignore: f['ignore-rule-conflicts'] } });
    for (const s of plan.skills) s.dependency = g.items.find((i) => i.ref.path === s.prepared.path)?.dependency;
    return plan;
  });
  const planText = plans.map((p) => formatPlan(p, ctx, { ...extra, policy: policy.name, scanners })).join('\n\n');
  const errors = plans.flatMap((p) => p.errors);
  const nothing = plans.every((p) => p.skills.every((s) => s.actions.every((a) => a.action === 'unchanged')));
  if (errors.length) {
    emit(io, f, { ok: false, plans: plans.map(planJson), errors }, `${planText}\n\nnothing installed: fix the errors above`);
    return EXIT.REFUSED;
  }
  if (!f.yes && !nothing) {
    emit(io, f, { ok: false, needs_confirmation: true, plans: plans.map(planJson) }, `${planText}\n\nreview the plan, then re-run with --yes to validate and install`);
    return EXIT.NEEDS_APPROVAL;
  }
  const out = [planText, ''];
  const all = [];
  let code = EXIT.OK;
  for (const plan of plans) {
    const r = executePlan(plan, { policy, scanners, consent, ctx });
    all.push({ ...r, results: r.results.map((x) => (x.unchanged ? x : publicAssessment(x))) });
    for (const a of r.results) if (!a.unchanged) out.push(formatAssessment(a));
    if (r.ok) {
      for (const rf of r.ruleFiles ?? []) out.push(`${rf.file}: removed ${rf.removed.map((x) => `line ${x.line} "${x.text}"`).join('; ')} (backup ${path.relative(ctx.projectRoot, rf.backup)})`);
      out.push(r.written.length ? `installed: ${r.written.map((w) => (plan.scope === 'global' ? w : path.relative(ctx.projectRoot, w))).join(', ')}` : 'already up to date');
      for (const id of plan.agents) if (ADAPTERS[id].hint && r.written.length) out.push(`hint: ${ADAPTERS[id].hint}`);
    } else {
      out.push(`nothing installed: ${r.blocked.join(', ')} not allowed by policy ${policy.name}`);
      code = Math.max(code, exitFor(r.results.map((x) => x.decision.outcome)));
    }
  }
  emit(io, f, { ok: code === EXIT.OK, runs: all }, out.join('\n'));
  return code;
}

const planJson = (p) => ({
  scope: p.scope, agents: p.agents, dirs: p.dirs, warnings: p.warnings, errors: p.errors,
  skills: p.skills.map((s) => ({ name: s.prepared.name, source: s.prepared.source.id, path: s.prepared.path, revision: s.prepared.revision, content_hash: s.hash, tech: s.tech, dependency: !!s.dependency, actions: s.actions })),
});

async function cmdAdd(args, io) {
  const f = args.f;
  const specs = args._.slice(2);
  if (!specs.length) throw new CliError(EXIT.USAGE, 'add needs at least one <spec>');
  const ctx = ctxOf(f);
  const agents = selectAgents({ agent: f.agent, allAgents: f['all-agents'] }, { env: ctx.env });
  const { resolveSpec } = await import('./registry/resolve.js');
  const { resolveTechDeps } = await import('./install/deps.js');
  const techs = loadTechnologies(ctx);
  const { sources } = loadSources(ctx);
  const items = [];
  const rootTechs = [];
  for (const spec of specs) {
    const r = resolveSpec(spec, { techs, sources, env: ctx.env, ref: f.ref });
    if (!r.refs.length) throw new CliError(EXIT.REFUSED, `${spec}: no vetted skill for this technology yet (see \`medra-skills tech info ${spec}\`)`);
    if (r.tech) rootTechs.push(r.tech.id);
    for (const ref of r.refs) items.push({ ref: { ...ref, ref: f.ref }, tech: r.tech?.id ?? null });
  }
  const deps = resolveTechDeps(rootTechs, techs);
  const related = deps.added.filter((id) => techs.get(id).skills.length);
  if (f['with-deps']) {
    for (const id of related) for (const c of candidatesFor(id, techs, sources).filter((c) => c.source_known)) items.push({ ref: { source: c.source, path: c.path, name: c.name }, tech: id, dependency: true });
  }
  const seen = new Set();
  const unique = items.filter((i) => { const k = `${i.ref.source}:${i.ref.path}`; if (seen.has(k)) return false; seen.add(k); return true; });
  return runPlans([{ items: unique, agents, scope: scopeOf(f) }], args, io, { related: f['with-deps'] ? [] : related, cycles: deps.cycles });
}

async function lockGroups(args, { latest }) {
  const f = args.f;
  const ctx = ctxOf(f);
  const scope = scopeOf(f);
  const { readLock } = await import('./install/lockfile.js');
  const lock = readLock(scope, ctx);
  const names = args._.slice(2);
  for (const n of names) if (!lock.skills[n]) throw new CliError(EXIT.REFUSED, `${n} is not in the ${scope} lockfile`);
  const entries = Object.values(lock.skills).filter((e) => !names.length || names.includes(e.name));
  const { sources } = loadSources(ctx);
  const { resolveRevision } = await import('./registry/sources.js');
  const groups = [];
  const current = [];
  for (const e of entries) {
    const source = sources.get(e.source);
    if (!source) throw new CliError(EXIT.REFUSED, `${e.name}: source ${e.source} is not defined here (add it with \`medra-skills tech sources add\`)`);
    const item = { ref: { source: e.source, path: e.path, name: e.name }, tech: e.tech };
    if (latest) {
      const rev = resolveRevision(source);
      if (rev === e.revision) { current.push(e.name); continue; }
      item.revision = rev;
    } else {
      item.revision = e.revision;
      item.expectHash = e.content_hash;
    }
    groups.push({ items: [item], agents: e.agents, scope });
  }
  return { groups, current };
}

async function cmdUpdate(args, io) {
  const { groups, current } = await lockGroups(args, { latest: true });
  if (!groups.length) { emit(io, args.f, { updated: [], current }, current.length ? `up to date: ${current.join(', ')}` : 'nothing installed'); return EXIT.OK; }
  return runPlans(groups, args, io);
}

async function cmdInstall(args, io) {
  if (args._.length > 2) throw new CliError(EXIT.USAGE, 'install reproduces the lockfile; to add skills use `tech add`');
  const { groups } = await lockGroups(args, { latest: false });
  if (!groups.length) { emit(io, args.f, { installed: [] }, 'lockfile is empty'); return EXIT.OK; }
  return runPlans(groups, args, io);
}

async function cmdRemove(args, io) {
  const names = args._.slice(2);
  if (!names.length) throw new CliError(EXIT.USAGE, 'remove needs at least one skill name');
  const ctx = ctxOf(args.f);
  const { removeSkills } = await import('./install/engine.js');
  const removed = removeSkills(names, { scope: scopeOf(args.f), ctx, force: args.f.force });
  emit(io, args.f, { removed }, removed.length ? removed.map((r) => `removed ${path.relative(ctx.projectRoot, r) || r}`).join('\n') : 'removed from the lockfile (no files on disk)');
  return EXIT.OK;
}

async function cmdInstalled(args, io) {
  const ctx = ctxOf(args.f);
  const scope = scopeOf(args.f);
  const { installedStatus } = await import('./install/engine.js');
  const rows = installedStatus({ scope, ctx });
  const text = rows.length ? table(rows.map((e) => [e.name, `${e.source}@${e.revision.slice(0, 12)}`, e.agents.join(','), e.security?.status ?? '?', e.targets.map((t) => `${t.dir}:${t.state}`).join(' ')]), ['SKILL', 'SOURCE', 'AGENTS', 'SECURITY', 'TARGETS'])
    : `no technology skills installed (${scope})`;
  emit(io, args.f, { scope, skills: rows }, text);
  return rows.some((e) => e.targets.some((t) => t.state !== 'ok')) ? EXIT.REFUSED : EXIT.OK;
}

async function cmdRules(args, io) {
  const f = args.f;
  const ctx = ctxOf(f);
  const R = await import('./rules/index.js');
  const fmt = (rules) => (rules.length ? rules.map((r) => `  ${r.origin.file}:${r.line}  ${r.topic.padEnd(22)} ${(r.polarity ?? `${r.mode} ${r.value}`).padEnd(14)} "${r.text}"`).join('\n') : '  (no rules on the known topics)');
  if (f['agents-md'] || f['project-rules']) {
    const { ADAPTERS: A, AGENT_IDS, instructionFiles } = await import('./adapters/index.js');
    const list = [];
    const agentsMd = path.join(ctx.projectRoot, 'AGENTS.md');
    if (fs.existsSync(agentsMd)) list.push({ file: agentsMd, display: 'AGENTS.md' });
    if (f['project-rules']) {
      const ids = f.agent ? selectAgents({ agent: f.agent }, { env: ctx.env }) : AGENT_IDS;
      const seen = new Set(list.map((x) => x.file));
      for (const id of ids) for (const sc of ['project', 'global']) for (const x of instructionFiles(A[id], sc, ctx)) if (!seen.has(x.file)) { seen.add(x.file); list.push(x); }
    }
    if (!list.length) throw new CliError(EXIT.REFUSED, f['project-rules'] ? 'no instruction files found (AGENTS.md, CLAUDE.md, .cursor/rules, …)' : `${agentsMd} not found`);
    const out = list.map((x) => {
      const rules = R.extractRules(fs.readFileSync(x.file, 'utf8'), { kind: 'instructions', name: x.display, file: x.display });
      return { file: x.display, rules, text: `${x.display}\n${fmt(rules)}` };
    });
    emit(io, f, { files: out.map(({ text, ...rest }) => rest) }, out.map((x) => x.text).join('\n\n'));
    return EXIT.OK;
  }
  const specs = args._.slice(2);
  if (!specs.length) throw new CliError(EXIT.USAGE, 'rules needs a <spec> or --agents-md');
  const { refs, sources } = await resolveRefs(specs, ctx, f);
  const out = [];
  const all = [];
  for (const ref of refs) {
    const p = prepareSkill(ref, { sources, env: ctx.env });
    const rules = R.skillRulesFromFiles(p.name, p.files);
    all.push({ skill: p.name, rules });
    out.push(`${p.name} (${p.source.id}:${p.path})\n${fmt(rules)}`);
  }
  emit(io, f, { skills: all }, out.join('\n\n'));
  return EXIT.OK;
}

const TECH = { rules: cmdRules, add: cmdAdd, update: cmdUpdate, install: cmdInstall, remove: cmdRemove, installed: cmdInstalled, sources: cmdSources, list: cmdList, search: cmdSearch, info: cmdInfo, scan: cmdScan, approve: cmdApprove, doctor: cmdDoctor };

export const STACK_HELP = `medra-skills stack <command>   (experimental) detect the project's technologies

  detect                               Technologies, evidence and confidence (reads files only)
  recommend [--min-confidence low|medium|high]
                                       Vetted skills for the detected stack, suggested dependencies, gaps
  install-recommended --agent <a>[,<a>] | --all-agents [--global] [--with-deps] [--yes]
                                       Plan and install the recommendation (never without --yes)

Common: --dir <project>  --json`;

export const PROFILE_HELP = `medra-skills profile <command>   (experimental) reusable technology compositions

  list                                 Built-in, global and project profiles
  show <id>
  create <id> --tech <t>[,<t>] [--name <n>] [--description <d>] [--global] [--force]
                                       Create (or with --force edit; bumps the patch version)
  export <id>                          Print the profile JSON (share it, then \`profile import\`)
  import <file> [--global] [--force]
  install <id> --agent <a>[,<a>] | --all-agents [--global] [--with-deps] [--yes]

Common: --dir <project>  --json`;

async function loadDetect() {
  return import('./stack/detect.js');
}

async function cmdDetect(args, io) {
  const ctx = ctxOf(args.f);
  const { detectStack } = await loadDetect();
  const found = detectStack(ctx.projectRoot, loadTechnologies(ctx));
  const byCat = new Map();
  for (const d of found) (byCat.get(d.category) ?? byCat.set(d.category, []).get(d.category)).push(d);
  const lines = found.length ? ['Detected technologies:'] : ['No known technology detected.'];
  for (const [cat, list] of byCat) {
    lines.push('', `${cat[0].toUpperCase()}${cat.slice(1)}:`);
    for (const d of list) lines.push(`  ${d.name.padEnd(26)} ${d.confidence.padEnd(6)}  ${d.evidence[0]}${d.evidence.length > 1 ? ` (+${d.evidence.length - 1} more)` : ''}`);
  }
  if (found.length) lines.push('', 'Run: medra-skills stack recommend');
  emit(io, args.f, { project: ctx.projectRoot, technologies: found }, lines.join('\n'));
  return EXIT.OK;
}

async function recommendation(args) {
  const f = args.f;
  const ctx = ctxOf(f);
  const { detectStack, recommend } = await loadDetect();
  const techs = loadTechnologies(ctx);
  const { sources } = loadSources(ctx);
  const { readLock } = await import('./install/lockfile.js');
  const detected = detectStack(ctx.projectRoot, techs);
  const min = f['min-confidence'] ?? 'medium';
  if (!['low', 'medium', 'high'].includes(min)) throw new CliError(EXIT.USAGE, '--min-confidence must be low, medium or high');
  const rec = recommend(detected, techs, sources, { minConfidence: min, installed: readLock(scopeOf(f), ctx).skills });
  return { ctx, techs, sources, detected, rec };
}

async function cmdRecommend(args, io) {
  const { techs, sources, rec } = await recommendation(args);
  const lines = [];
  if (rec.skills.length) {
    lines.push('Recommended skills:', table(rec.skills.map((s) => [s.name, s.tech, `${s.source} (${sources.get(s.source).trust})`, s.confidence, s.installed ? 'installed' : '']), ['SKILL', 'TECHNOLOGY', 'SOURCE', 'CONFIDENCE', '']));
  } else lines.push('No vetted skill matches the detected stack.');
  if (rec.suggested.length) lines.push('', `Related technologies with skills (install with --with-deps): ${rec.suggested.map((id) => techs.get(id).name).join(', ')}`);
  if (rec.gaps.length) lines.push('', `Detected but no vetted skill yet: ${rec.gaps.map((id) => techs.get(id).name).join(', ')}`);
  for (const c of rec.conflicts) lines.push(`conflict: ${c.name} from ${c.a} and ${c.b}`);
  lines.push('', 'Security status is evaluated when installing (own checks + scanner + policy).', 'Run: medra-skills stack install-recommended --agent <agent>[,<agent>]');
  emit(io, args.f, rec, lines.join('\n'));
  return EXIT.OK;
}

function techItems(ids, techs, sources, { dependency = false } = {}) {
  return ids.flatMap((id) => candidatesFor(id, techs, sources).filter((c) => c.source_known)
    .map((c) => ({ ref: { source: c.source, path: c.path, name: c.name }, tech: id, dependency })));
}

function dedupe(items) {
  const seen = new Set();
  return items.filter((i) => { const k = `${i.ref.source}:${i.ref.path}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

async function cmdInstallRecommended(args, io) {
  const f = args.f;
  const { ctx, techs, sources, rec } = await recommendation(args);
  const agents = selectAgents({ agent: f.agent, allAgents: f['all-agents'] }, { env: ctx.env });
  if (rec.conflicts.length) throw new CliError(EXIT.REFUSED, `recommendation has conflicts: ${rec.conflicts.map((c) => c.name).join(', ')}`);
  const items = dedupe([...techItems(rec.technologies, techs, sources), ...(f['with-deps'] ? techItems(rec.suggested, techs, sources, { dependency: true }) : [])]);
  if (!items.length) { emit(io, f, { installed: [] }, 'nothing to install: no vetted skill for the detected stack'); return EXIT.OK; }
  return runPlans([{ items, agents, scope: scopeOf(f) }], args, io, { related: f['with-deps'] ? [] : rec.suggested });
}

async function cmdProfile(args, io) {
  const f = args.f;
  const [sub = 'list', id] = args._.slice(1);
  const ctx = ctxOf(f);
  const P = await import('./stack/profiles.js');
  const techs = loadTechnologies(ctx);
  if (sub === 'list') {
    const all = [...P.loadProfiles(ctx).values()];
    emit(io, f, { profiles: all }, table(all.map((p) => [p.id, p.version, p.scope, p.name, `${p.technologies.length} technologies`]), ['ID', 'VERSION', 'SCOPE', 'NAME', 'CONTENT']));
    return EXIT.OK;
  }
  if (!id) throw new CliError(EXIT.USAGE, `profile ${sub} needs an id${sub === 'import' ? ' (a file path)' : ''}`);
  if (sub === 'show') {
    const p = P.getProfile(id, ctx);
    const rows = p.technologies.map((t) => [t, techs.get(t)?.name ?? '?', techs.get(t)?.skills.length ? techs.get(t).skills.map((s) => path.posix.basename(s.path)).join(', ') : 'no vetted skill yet']);
    emit(io, f, { profile: p }, `${p.name} (${p.id} ${p.version}, ${p.scope})\n${p.description}\n\n${table(rows, ['TECHNOLOGY', 'NAME', 'SKILLS'])}${p.skills.length ? `\n\npinned skills: ${p.skills.map((s) => `${s.spec}${s.ref ? `@${s.ref}` : ''}`).join(', ')}` : ''}`);
    return EXIT.OK;
  }
  const scope = f.global ? 'global' : 'project';
  if (sub === 'create') {
    const technologies = f.tech ? String(f.tech).split(',').map((s) => s.trim()).filter(Boolean) : undefined;
    if (!technologies && !f.force) throw new CliError(EXIT.USAGE, 'profile create needs --tech <t>[,<t>]');
    const p = P.saveProfile({ id, name: f.name, description: f.description, technologies }, { scope, ctx, techs, force: f.force });
    emit(io, f, { profile: p }, `saved profile ${p.id} ${p.version} (${scope})`);
    return EXIT.OK;
  }
  if (sub === 'export') { io.out.write(`${JSON.stringify(P.exportProfile(id, ctx), null, 2)}\n`); return EXIT.OK; }
  if (sub === 'import') {
    const p = P.importProfile(id, { scope, ctx, techs, force: f.force });
    emit(io, f, { profile: p }, `imported profile ${p.id} ${p.version} (${scope})`);
    return EXIT.OK;
  }
  if (sub === 'install') {
    const p = P.getProfile(id, ctx);
    const agents = selectAgents({ agent: f.agent, allAgents: f['all-agents'] }, { env: ctx.env });
    const { sources } = loadSources(ctx);
    const { resolveSpec } = await import('./registry/resolve.js');
    const { resolveTechDeps } = await import('./install/deps.js');
    const items = techItems(p.technologies, techs, sources);
    for (const s of p.skills) for (const ref of resolveSpec(s.spec, { techs, sources, env: ctx.env, ref: s.ref }).refs) items.push({ ref: { ...ref, ref: s.ref } });
    const gaps = p.technologies.filter((t) => !techs.get(t)?.skills.length);
    const related = resolveTechDeps(p.technologies, techs).added.filter((t) => techs.get(t).skills.length);
    if (f['with-deps']) items.push(...techItems(related, techs, sources, { dependency: true }));
    if (gaps.length) io.err.write(`note: no vetted skill yet for ${gaps.join(', ')}\n`);
    return runPlans([{ items: dedupe(items), agents, scope: scopeOf(f) }], args, io, { related: f['with-deps'] ? [] : related });
  }
  throw new CliError(EXIT.USAGE, `unknown profile command: ${sub}`);
}

const STACK = { detect: cmdDetect, recommend: cmdRecommend, 'install-recommended': cmdInstallRecommended };

/** Entry point. Returns (a promise of) the exit code; CliError is reported on stderr. */
export async function run(argv, io = { out: process.stdout, err: process.stderr }) {
  try {
    const args = parse(argv);
    const [ns, cmd] = args._;
    if (ns === 'tech') {
      if (!cmd || cmd === 'help' || args.f.help) { io.out.write(`${HELP}\n`); return cmd || args.f.help ? EXIT.OK : EXIT.USAGE; }
      const fn = TECH[cmd];
      if (!fn) throw new CliError(EXIT.USAGE, `unknown tech command: ${cmd}`);
      return await fn(args, io);
    }
    if (ns === 'stack') {
      if (!cmd || cmd === 'help' || args.f.help) { io.out.write(`${STACK_HELP}\n`); return cmd || args.f.help ? EXIT.OK : EXIT.USAGE; }
      const fn = STACK[cmd];
      if (!fn) throw new CliError(EXIT.USAGE, `unknown stack command: ${cmd}`);
      return await fn(args, io);
    }
    if (ns === 'profile') {
      if (cmd === 'help' || args.f.help) { io.out.write(`${PROFILE_HELP}\n`); return EXIT.OK; }
      return await cmdProfile(args, io);
    }
    throw new CliError(EXIT.USAGE, `unknown namespace: ${ns}`);
  } catch (err) {
    if (!(err instanceof CliError)) throw err;
    io.err.write(`medra-skills: ${err.message}\n`);
    return err.code;
  }
}
