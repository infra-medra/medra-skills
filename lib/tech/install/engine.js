// Installation engine: plan → assess every skill → write to temp dirs → verify hash → rename into place → record.
// All-or-nothing per run: if any skill is not allowed, nothing is written; if any write or rename fails,
// every target is restored. Never touches folders it did not create (bundled medra skills, hand-written skills,
// skills managed by other tools).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { uninstallSkill } from '../../../bin/medra-skills.js';
import { ADAPTERS, duplicateVisibility, writeDir } from '../adapters/index.js';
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
export function buildPlan(items, { agents, scope, ctx, sources, force = false }) {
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
  const dupes = duplicateVisibility(agents, dirs, scope, ctx);
  for (const d of dupes) warnings.push(`${ADAPTERS[d.agent].label} reads ${d.dirs.length} of the target directories (${d.dirs.map((x) => path.relative(ctx.projectRoot, x) || x).join(', ')}) and will see these skills twice`);
  return { scope, agents, dirs, skills, warnings, errors, duplicates: dupes };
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
    commit(ops, hooks);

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
    return { ok: true, results, written: ops.map((o) => path.join(o.dir, o.s.prepared.name)), blocked: [] };
  } finally {
    for (const r of results) r.staged?.cleanup?.();
  }
}

function commit(ops, hooks) {
  const written = [];
  const swapped = [];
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
  } catch (err) {
    for (const sw of swapped.reverse()) {
      if (fs.existsSync(sw.dest) && !fs.existsSync(sw.tmp)) fs.rmSync(sw.dest, { recursive: true, force: true });
      if (sw.backup && fs.existsSync(sw.backup)) fs.renameSync(sw.backup, sw.dest);
    }
    for (const t of written) fs.rmSync(t, { recursive: true, force: true });
    throw err instanceof CliError ? err : new CliError(EXIT.REFUSED, `install failed and was rolled back: ${err.message}`);
  }
  for (const sw of swapped) if (sw.backup) fs.rmSync(sw.backup, { recursive: true, force: true });
}

function ensureProjectIgnore(scope, ctx) {
  if (scope === 'global') return;
  const file = path.join(projectHome(ctx.projectRoot), '.gitignore');
  if (!fs.existsSync(file)) fs.writeFileSync(file, '# medra-skills: commit skills.lock.json, sources.json and policy.json; keep the audit log local\naudit.log.jsonl\n');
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
