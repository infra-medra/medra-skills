// CLI for `medra-skills tech | stack | profile`. Loaded lazily by bin/medra-skills.js.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { searchTechnologies, loadTechnologies, findTechnology, candidatesFor } from './registry/catalog.js';
import { addSource, getSource, listSourceSkills, loadSources, removeSource } from './registry/sources.js';
import { CliError, EXIT, globalHome, projectHome, table } from './util.js';
import { prepareSkill, scannerSetup } from './install/prepare.js';
import { loadPolicy } from './security/policy.js';
import { assessSkill } from './security/validate.js';
import { recordApproval } from './security/audit.js';

export const HELP = `medra-skills tech <command>   (experimental) technology skills from external sources

  sources list                         Sources: built-in, global, project
  sources add <id> --git <url> | --local <dir> [--glob <g>]… [--global] [--trust community|private]
  sources remove <id> [--global]
  sources show <id> [--ref <ref>]      Skills a source offers at a commit (fetches with git)
  list                                 Technologies in the catalog and their coverage
  search <query>                       Search technologies by name, alias or category
  info <tech | source/skill | source:path> [--ref <ref>]
  scan <spec>… [--security standard|strict|custom] [--yes]
                                       Validate without installing: own checks + scanner + policy
  approve <spec> --reason "<text>"     Approve a skill whose policy result is "needs approval"
                                       (bound to its content hash; any change needs a new approval)
  doctor [--security]                  Scanner, token, consent and policy status

  <spec> = <technology> | <source>/<skill> | <source>:<path>   (--yes also accepts sending skill
           content to the scanner provider, once; recorded in ~/.medra-skills/config.json)

Common: --dir <project>  --json`;

const BOOL = new Set(['json', 'global', 'project', 'yes', 'force', 'all-agents', 'help', 'strict-duplicates', 'remote']);
const VALUE = new Set(['dir', 'git', 'local', 'glob', 'trust', 'ref', 'agent', 'security', 'reason', 'owner', 'license']);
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
    lines.push(`  ${fnd.severity.padEnd(8)} ${fnd.source === 'static' ? '' : `${fnd.source}:`}${fnd.rule}${fnd.file ? ` ${fnd.file}${fnd.line ? `:${fnd.line}` : ''}` : ''} — ${fnd.message}`);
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
  if (!specs.length) throw new CliError(EXIT.USAGE, `${args._[1]} needs at least one <spec>`);
  const ctx = ctxOf(f);
  const { refs, sources } = await resolveRefs(specs, ctx, f);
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
    checks.push({ check: `consent ${s.id}`, ok: !!config.security.consent?.[s.id]?.accepted, detail: config.security.consent?.[s.id]?.at ?? `not given — ${s.transmits}` });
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

const TECH = { sources: cmdSources, list: cmdList, search: cmdSearch, info: cmdInfo, scan: cmdScan, approve: cmdApprove, doctor: cmdDoctor };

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
    throw new CliError(EXIT.USAGE, `${ns} commands are not available yet`);
  } catch (err) {
    if (!(err instanceof CliError)) throw err;
    io.err.write(`medra-skills: ${err.message}\n`);
    return err.code;
  }
}
