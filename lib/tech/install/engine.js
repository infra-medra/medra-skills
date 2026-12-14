// Installation engine: plan → assess every skill → write to temp dirs → verify hash → rename into place → record.
// All-or-nothing per run: if any skill is not allowed, nothing is written; if any write or rename fails,
// every target is restored. Never touches folders it did not create (bundled medra skills, hand-written skills,
// skills managed by other tools).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { uninstallSkill } from '../../../bin/medra-skills.js';
import { ADAPTERS, duplicateVisibility, instructionFiles, readDirs, writeDir } from '../adapters/index.js';
import { extractRules, findRuleConflicts, isInstructions, removeSentences, skillRulesFromDir, skillRulesFromFiles } from '../rules/index.js';
import { audit } from '../security/audit.js';
import { assessSkill, materialize } from '../security/validate.js';
import { CliError, contentHash, EXIT, globalHome, nowIso, PKG_ROOT, projectHome, readJson, sha256, walkFiles } from '../util.js';
import { findConflicts } from './deps.js';
import { loadDir, readLock, storeDir, writeLock } from './lockfile.js';
import { prepareSkill } from './prepare.js';

export const MANIFEST = '.medra-skills.json';
const pkgVersion = () => readJson(path.join(PKG_ROOT, 'package.json')).version;
const rand = () => crypto.randomBytes(4).toString('hex');

export const stateDirOf = (scope, ctx) => (scope === 'global' ? globalHome(ctx.env) : projectHome(ctx.projectRoot));

/** What is in <dir>/<name> today, from the engine's point of view. */
export function inspectTarget(dir, name, expectedHash) {
  const dest = path.join(dir, name);
  if (!fs.existsSync(dest)) return { state: 'absent' };
  const manifest = readJson(path.join(dest, MANIFEST), null);
  if (!manifest) return { state: 'unmanaged' };
  if (manifest.origin !== 'external') return { state: 'bundled' };
  const files = manifest.files ?? {};
  const modified = Object.entries(files).filter(([rel, h]) => {
    const full = path.join(dest, ...rel.split('/'));
    return !fs.existsSync(full) || sha256(fs.readFileSync(full)) !== h;
  }).map(([rel]) => rel);
  const extra = walkFiles(dest).filter((rel) => rel !== MANIFEST && !Object.hasOwn(files, rel));
  if (modified.length || extra.length) return { state: 'modified', manifest, modified, extra };
  return { state: manifest.content_hash === expectedHash ? 'current' : 'outdated', manifest };
}

/**
 * Build a plan. items: [{ ref: { source, path, name, ref? }, tech?, revision?, expectHash? }]
 * → { scope, agents, dirs, skills: [{ prepared, tech, actions: [{ dir, action, reason }] }], warnings, errors }
 */
export function buildPlan(items, { agents, scope, ctx, sources, force = false, rules = {} }) {
  const errors = [];
  const warnings = [];
  const dirs = [...new Set(agents.map((a) => writeDir(ADAPTERS[a], scope, ctx)))];
  const lock = readLock(scope, ctx);
  const skills = [];
  for (const item of items) {
    const prepared = prepareSkill(item.ref, { sources, env: ctx.env, revision: item.revision });
    const hash = contentHash(materialize(prepared.files).map((f) => ({ rel: f.rel, content: f.content })));
    if (item.expectHash && item.expectHash !== hash) {
      errors.push(`${prepared.name}: content at ${prepared.revision} has hash ${hash}, lockfile expects ${item.expectHash} (history rewritten?)`);
    }
    const actions = dirs.map((dir) => {
      const t = inspectTarget(dir, prepared.name, hash);
      if (t.state === 'absent') return { dir, action: 'create' };
      if (t.state === 'current') return { dir, action: 'unchanged' };
      if (t.state === 'outdated') return { dir, action: 'replace' };
      if (t.state === 'modified') {
        if (force) return { dir, action: 'replace', reason: 'local edits discarded (--force)' };
        errors.push(`${path.join(dir, prepared.name)}: edited since install (${[...t.modified, ...t.extra].slice(0, 3).join(', ')}); use --force to replace`);
        return { dir, action: 'refuse' };
      }
      errors.push(`${path.join(dir, prepared.name)}: ${t.state === 'bundled' ? 'a bundled medra skill lives here' : 'a folder medra-skills did not create (hand-written or managed by another tool)'}; not touched`);
      return { dir, action: 'refuse' };
    });
    for (const a of agents) {
      const v = ADAPTERS[a].validate({ name: prepared.name, description: prepared.description });
      for (const p of v.problems) errors.push(`${prepared.name} on ${a}: ${p}`);
      for (const w of v.warnings) warnings.push(`${prepared.name} on ${a}: ${w}`);
    }
    if (path.posix.basename(prepared.path) !== prepared.name) warnings.push(`${prepared.name}: source folder is "${path.posix.basename(prepared.path)}"; installed as ${prepared.name}/ so every agent accepts it`);
    skills.push({ prepared, tech: item.tech ?? null, hash, actions });
  }
  const conflicts = findConflicts(skills.map((s) => ({ name: s.prepared.name, source: s.prepared.source.id, path: s.prepared.path })), lock.skills);
  for (const c of conflicts) {
    if (force && c.a.endsWith('(installed)')) warnings.push(`${c.name}: replacing ${c.a} with ${c.b} (--force)`);
    else errors.push(`${c.name}: conflict between ${c.a} and ${c.b}`);
  }
  const ruleCheck = checkRuleConflicts(skills, { agents, scope, ctx, rules });
  errors.push(...ruleCheck.errors);
  warnings.push(...ruleCheck.warnings);
  const dupes = duplicateVisibility(agents, dirs, scope, ctx);
  for (const d of dupes) warnings.push(`${ADAPTERS[d.agent].label} reads ${d.dirs.length} of the target directories (${d.dirs.map((x) => path.relative(ctx.projectRoot, x) || x).join(', ')}) and will see these skills twice`);
  return { scope, agents, dirs, skills, warnings, errors, duplicates: dupes, ruleConflicts: ruleCheck.conflicts, ruleFileEdits: ruleCheck.ruleFileEdits, instructionFiles: ruleCheck.instructionFiles, ignoredRuleConflicts: ruleCheck.ignored };
}

/**
 * Rule conflicts of every planned skill against the instruction files the selected agents load (project AGENTS.md
 * and each agent's own rules: CLAUDE.md, .claude/rules, .cursor/rules/*.mdc, .kiro/steering, .agents/rules,
 * GEMINI.md, .github/copilot-instructions.md…, project and personal), the skills they already load, and the other
 * skills of the plan. rules: { resolveAgentsMd, resolveRuleFiles, ignore }.
 */
export function checkRuleConflicts(skills, { agents, scope, ctx, rules = {} }) {
  const errors = [];
  const warnings = [];
  const planned = new Set(skills.map((s) => s.prepared.name));

  // Instruction files: project ones only for project installs (a global skill is not tied to this project);
  // personal ones always (they apply in every project).
  const files = new Map();
  const addFile = (f, agentId) => {
    const cur = files.get(f.file) ?? { ...f, agents: [] };
    if (agentId && !cur.agents.includes(agentId)) cur.agents.push(agentId);
    files.set(f.file, cur);
  };
  if (scope === 'project') {
    const agentsMd = path.join(ctx.projectRoot, 'AGENTS.md');
    if (fs.existsSync(agentsMd)) addFile({ file: agentsMd, display: 'AGENTS.md', scope: 'project' }, null);
  }
  for (const a of agents) {
    if (scope === 'project') for (const f of instructionFiles(ADAPTERS[a], 'project', ctx)) addFile(f, a);
    for (const f of instructionFiles(ADAPTERS[a], 'global', ctx)) addFile(f, a);
  }
  const instructionRules = [];
  for (const f of files.values()) {
    f.text = fs.readFileSync(f.file, 'utf8');
    instructionRules.push(...extractRules(f.text, { kind: 'instructions', name: f.display, file: f.display, abs: f.file, scope: f.scope }));
  }

  const installed = [];
  const seenDirs = new Set();
  // Agents load project and personal (global) skills together: check both.
  for (const a of agents) {
    for (const dir of [...readDirs(ADAPTERS[a], 'project', ctx), ...readDirs(ADAPTERS[a], 'global', ctx)]) {
      if (seenDirs.has(dir) || !fs.existsSync(dir)) continue;
      seenDirs.add(dir);
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!e.isDirectory() || planned.has(e.name) || e.name.startsWith('.')) continue;
        const skillDir = path.join(dir, e.name);
        if (fs.existsSync(path.join(skillDir, 'SKILL.md'))) installed.push(...skillRulesFromDir(e.name, skillDir));
      }
    }
  }
  const incoming = new Map(skills.map((s) => [s.prepared.name, skillRulesFromFiles(s.prepared.name, s.prepared.files)]));
  const conflicts = [];
  for (const [name, own] of incoming) {
    const others = [...instructionRules, ...installed, ...[...incoming].filter(([n]) => n !== name).flatMap(([, r]) => r)];
    conflicts.push(...findRuleConflicts(own, others));
  }

  const edits = new Map();
  for (const c of conflicts) {
    if (rules.ignore) { warnings.push(`rule conflict ignored (--ignore-rule-conflicts): ${c.impediment}`); continue; }
    const o = c.other.origin;
    if (isInstructions(o)) {
      const isAgentsMd = o.scope === 'project' && o.file === 'AGENTS.md';
      const resolvable = o.scope === 'project' && (rules.resolveRuleFiles || (isAgentsMd && rules.resolveAgentsMd));
      if (resolvable) {
        const e = edits.get(o.abs) ?? { file: o.abs, display: o.file, hash: sha256(files.get(o.abs).text), edits: [] };
        e.edits.push({ line: c.other.line, start: c.other.start, end: c.other.end, text: c.other.text, topic: c.topic, skill: c.skill });
        edits.set(o.abs, e);
        warnings.push(`${o.file}:${c.other.line} will be removed to resolve the conflict with ${c.skill}: "${c.other.text}"`);
      } else if (o.scope === 'global') {
        errors.push(`rule conflict with ${o.file} — ${c.impediment}\n      ${o.file} applies to every project, so medra-skills never edits it: change that sentence yourself, or do not install ${c.skill}`);
      } else {
        const flag = isAgentsMd ? '--resolve-agents-md (or --resolve-rule-files)' : '--resolve-rule-files';
        errors.push(`rule conflict with ${o.file} — ${c.impediment}\n      to install ${c.skill} anyway, remove that sentence from ${o.file}: re-run with ${flag} (backup kept; restored if the install fails)`);
      }
    } else {
      const fix = o.dir && fs.existsSync(path.join(o.dir, MANIFEST))
        ? (readJson(path.join(o.dir, MANIFEST), {}).origin === 'external' ? `medra-skills tech remove ${o.name}` : `medra-skills uninstall ${o.name}`)
        : null;
      errors.push(`rule conflict with skill ${o.name} — ${c.impediment}\n      install only one of them${fix ? ` (to remove the other: ${fix})` : ''}`);
    }
  }
  return { conflicts, errors, warnings, ruleFileEdits: [...edits.values()], instructionFiles: [...files.values()].map(({ text, ...f }) => f), ignored: rules.ignore ? conflicts : [] };
}

/** Transactional edit of one instruction file: apply() writes atomically after a backup, undo() restores it. */
function ruleFileStep(edit, stateDir) {
  let original = null;
  return {
    apply() {
      original = fs.readFileSync(edit.file, 'utf8');
      if (sha256(original) !== edit.hash) throw new CliError(EXIT.REFUSED, `${edit.display} changed since the plan was made; re-run`);
      const { text, removed } = removeSentences(original, edit.edits);
      const backup = path.join(stateDir, 'backups', `${edit.display.replace(/[\\/]/g, '__')}.${new Date().toISOString().replace(/[:.]/g, '-')}.bak`);
      fs.mkdirSync(path.dirname(backup), { recursive: true });
      fs.writeFileSync(backup, original);
      const tmp = `${edit.file}.medra-tmp-${rand()}`;
      fs.writeFileSync(tmp, text);
      fs.renameSync(tmp, edit.file);
      edit.removed = removed;
      edit.backup = backup;
    },
    undo() {
      if (original !== null) fs.writeFileSync(edit.file, original);
    },
  };
}

function writeSkillDir(target, files, manifest) {
  fs.mkdirSync(target, { recursive: true });
  for (const f of files) {
    const full = path.join(target, ...f.rel.split('/'));
    if (!full.startsWith(target + path.sep)) throw new CliError(EXIT.REFUSED, `refusing to write outside ${target}: ${f.rel}`);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, f.content, { mode: f.exec ? 0o755 : 0o644 });
  }
  fs.writeFileSync(path.join(target, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
  const onDisk = walkFiles(target).filter((r) => r !== MANIFEST).map((rel) => ({ rel, content: fs.readFileSync(path.join(target, ...rel.split('/'))) }));
  if (contentHash(onDisk) !== manifest.content_hash) throw new CliError(EXIT.REFUSED, `${target}: written content does not match ${manifest.content_hash}`);
}

/**
 * Execute a plan. opts: { policy, scanners, consent, ctx, hooks?: { afterWrite?(op), afterRename?(op) } }
 * → { ok, results: [assessment…], written: [...], skipped: [...], blocked: [...] }
 */
export function executePlan(plan, { policy, scanners, consent, ctx, hooks = {} }) {
  if (plan.errors.length) throw new CliError(EXIT.REFUSED, `plan refused:\n  ${plan.errors.join('\n  ')}`);
  const stateDir = stateDirOf(plan.scope, ctx);
  const lock = readLock(plan.scope, ctx);
  const results = [];
  const work = [];
  try {
    for (const s of plan.skills) {
      const p = s.prepared;
      const locked = lock.skills[p.name];
      const pending = s.actions.filter((a) => a.action === 'create' || a.action === 'replace');
      // Idempotent re-run: same content already installed and allowed → no scan, no write.
      if (!pending.length && locked?.content_hash === s.hash && locked.security?.status === 'allowed') {
        results.push({ name: p.name, content_hash: s.hash, decision: { outcome: 'allow', basis: 'unchanged', reasons: [] }, unchanged: true });
        work.push({ s, a: null });
        continue;
      }
      const a = assessSkill(
        { name: p.name, files: p.files, source: p.source, ref: `${p.source.id}:${p.path}@${p.revision}` },
        { policy, stateDir, env: ctx.env, scanners, consent, keepStaged: true },
      );
      results.push(a);
      work.push({ s, a });
    }
    const notAllowed = results.filter((r) => r.decision.outcome !== 'allow');
    if (notAllowed.length) return { ok: false, results, written: [], blocked: notAllowed.map((r) => r.name) };

    const ops = [];
    for (const { s, a } of work) {
      if (!a) continue;
      for (const act of s.actions) if (act.action === 'create' || act.action === 'replace') ops.push({ s, a, dir: act.dir, action: act.action });
    }
    const edits = plan.ruleFileEdits ?? [];
    commit(ops, hooks, edits.map((e) => ruleFileStep(e, stateDir)));
    for (const e of edits) {
      audit(stateDir, { action: 'rule-file-edit', file: e.display, removed: e.removed, backup: e.backup, reason: e.edits.map((x) => `${x.topic} conflict with ${x.skill}`) });
    }
    for (const c of plan.ignoredRuleConflicts ?? []) audit(stateDir, { action: 'rule-conflict-ignored', skill: c.skill, topic: c.topic, other: c.other.origin, impediment: c.impediment });

    for (const { s, a } of work) {
      const p = s.prepared;
      const prev = lock.skills[p.name];
      if (!a) {
        lock.skills[p.name] = { ...prev, agents: [...new Set([...(prev.agents ?? []), ...plan.agents])], dirs: [...new Set([...(prev.dirs ?? []), ...plan.dirs.map((d) => storeDir(plan.scope, d, ctx))])] };
        continue;
      }
      lock.skills[p.name] = {
        name: p.name, source: p.source.id, source_url: p.source.url ?? null, path: p.path, revision: p.revision,
        declared_version: p.declared_version, content_hash: a.content_hash, tech: s.tech ?? prev?.tech ?? null,
        agents: [...new Set([...(prev?.agents ?? []), ...plan.agents])].sort(),
        dirs: [...new Set([...(prev?.dirs ?? []), ...plan.dirs.map((d) => storeDir(plan.scope, d, ctx))])].sort(),
        scope: plan.scope, license: a.license.id,
        security: {
          status: 'allowed', decision_basis: a.decision.basis, policy: policy.name,
          scanners: a.scanners.map((x) => ({ id: x.scanner, version: x.scanner_version, status: x.status, scanned_at: x.scanned_at })),
          findings_summary: a.findings_summary, approval: a.approval ? { by: a.approval.by, at: a.approval.at, reason: a.approval.reason } : null,
          report_refs: a.report_refs,
        },
        installed_at: prev?.installed_at ?? nowIso(), updated_at: nowIso(),
      };
      audit(stateDir, { action: prev ? 'update' : 'install', skill: p.name, source: p.source.id, revision: p.revision, content_hash: a.content_hash, agents: plan.agents, dirs: plan.dirs, decision_basis: a.decision.basis });
    }
    writeLock(plan.scope, ctx, lock);
    ensureProjectIgnore(plan.scope, ctx);
    return { ok: true, results, written: ops.map((o) => path.join(o.dir, o.s.prepared.name)), blocked: [], ruleFiles: edits.map((e) => ({ file: e.display, removed: e.removed, backup: e.backup })) };
  } finally {
    for (const r of results) r.staged?.cleanup?.();
  }
}

function commit(ops, hooks, steps = []) {
  const written = [];
  const swapped = [];
  const applied = [];
  try {
    for (const op of ops) {
      const p = op.s.prepared;
      fs.mkdirSync(op.dir, { recursive: true });
      const tmp = path.join(op.dir, `.medra-tmp-${p.name}-${rand()}`);
      written.push(tmp);
      writeSkillDir(tmp, op.a.files, {
        skill: p.name, origin: 'external', package_version: pkgVersion(), source: p.source.id, path: p.path, revision: p.revision,
        content_hash: op.a.content_hash, files: Object.fromEntries(op.a.files.map((f) => [f.rel, sha256(f.content)])),
      });
      op.tmp = tmp;
      hooks.afterWrite?.(op);
    }
    for (const op of ops) {
      const dest = path.join(op.dir, op.s.prepared.name);
      let backup = null;
      if (fs.existsSync(dest)) {
        backup = path.join(op.dir, `.medra-bak-${op.s.prepared.name}-${rand()}`);
        fs.renameSync(dest, backup);
      }
      swapped.push({ dest, backup, tmp: op.tmp });
      fs.renameSync(op.tmp, dest);
      hooks.afterRename?.(op);
    }
    for (const st of steps) {
      st.apply();
      applied.push(st);
      hooks.afterStep?.(st);
    }
  } catch (err) {
    for (const st of applied.reverse()) st.undo();
    for (const sw of swapped.reverse()) {
      if (fs.existsSync(sw.dest) && !fs.existsSync(sw.tmp)) fs.rmSync(sw.dest, { recursive: true, force: true });
      if (sw.backup && fs.existsSync(sw.backup)) fs.renameSync(sw.backup, sw.dest);
    }
    for (const t of written) fs.rmSync(t, { recursive: true, force: true });
    throw err instanceof CliError ? err : new CliError(EXIT.REFUSED, `install failed and was rolled back: ${err.message}`);
  }
  for (const sw of swapped) if (sw.backup) fs.rmSync(sw.backup, { recursive: true, force: true });
}

export function ensureProjectIgnore(scope, ctx) {
  if (scope === 'global') return;
  const file = path.join(projectHome(ctx.projectRoot), '.gitignore');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, '# medra-skills: commit skills.lock.json, sources.json, policy.json, mcp.json and mcp.lock.json;\n# keep the audit log and backups local\naudit.log.jsonl\nbackups/\n');
}

/** Remove managed external skills named in the lockfile. */
export function removeSkills(names, { scope, ctx, force = false }) {
  const lock = readLock(scope, ctx);
  const stateDir = stateDirOf(scope, ctx);
  const removed = [];
  for (const name of names) {
    const entry = lock.skills[name];
    if (!entry) throw new CliError(EXIT.REFUSED, `${name} is not installed in the ${scope} scope (see \`medra-skills tech installed${scope === 'global' ? ' --global' : ''}\`)`);
    for (const stored of entry.dirs ?? []) {
      const dir = loadDir(scope, stored, ctx);
      const t = inspectTarget(dir, name, entry.content_hash);
      if (t.state === 'absent') continue;
      if (t.state === 'bundled' || t.state === 'unmanaged') throw new CliError(EXIT.REFUSED, `${path.join(dir, name)} is not managed by medra-skills tech; not removed`);
      uninstallSkill(name, dir, { force });
      removed.push(path.join(dir, name));
    }
    delete lock.skills[name];
    audit(stateDir, { action: 'remove', skill: name, content_hash: entry.content_hash, dirs: entry.dirs });
  }
  writeLock(scope, ctx, lock);
  return removed;
}

/** State of every lock entry on disk. */
export function installedStatus({ scope, ctx }) {
  const lock = readLock(scope, ctx);
  return Object.values(lock.skills).map((e) => ({
    ...e,
    targets: (e.dirs ?? []).map((stored) => {
      const dir = loadDir(scope, stored, ctx);
      const t = inspectTarget(dir, e.name, e.content_hash);
      return { dir: stored, state: t.state === 'current' ? 'ok' : t.state };
    }),
  }));
}
