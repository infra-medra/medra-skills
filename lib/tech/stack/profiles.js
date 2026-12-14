// Stack profiles: named, versioned compositions of technologies and pinned skills.
// Built-in (catalog/profiles), global (~/.medra-skills/profiles) and project (.medra-skills/profiles, shareable
// by committing them). Later scopes override earlier ones by id.
import fs from 'node:fs';
import path from 'node:path';
import { CATALOG_DIR, CliError, EXIT, globalHome, projectHome, readJson, writeJson } from '../util.js';

const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

const dirOf = (scope, ctx) => (scope === 'builtin' ? path.join(CATALOG_DIR, 'profiles')
  : scope === 'global' ? path.join(globalHome(ctx.env), 'profiles') : path.join(projectHome(ctx.projectRoot), 'profiles'));

export function validateProfile(p, techs) {
  const problems = [];
  if (!p || typeof p !== 'object') return ['not a JSON object'];
  if (!ID_RE.test(p.id ?? '')) problems.push(`invalid id: ${p.id}`);
  if (!/^\d+\.\d+\.\d+$/.test(p.version ?? '')) problems.push('version must be MAJOR.MINOR.PATCH');
  if (!Array.isArray(p.technologies)) problems.push('technologies must be an array');
  for (const t of p.technologies ?? []) if (!techs.has(t)) problems.push(`unknown technology: ${t}`);
  for (const s of p.skills ?? []) {
    if (typeof s !== 'object' || typeof s.spec !== 'string') problems.push('skills entries must be { "spec": "<source>/<skill>", "ref"?: "<commit|tag>" }');
  }
  return problems;
}

export function loadProfiles(ctx) {
  const map = new Map();
  for (const scope of ['builtin', 'global', 'project']) {
    const dir = dirOf(scope, ctx);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
      const p = readJson(path.join(dir, f));
      map.set(p.id, { ...p, skills: p.skills ?? [], scope });
    }
  }
  return map;
}

export function getProfile(id, ctx) {
  const p = loadProfiles(ctx).get(id);
  if (!p) throw new CliError(EXIT.USAGE, `unknown profile: ${id} (see \`medra-skills profile list\`)`);
  return p;
}

function bump(version) {
  const [a, b, c] = String(version ?? '0.0.0').split('.').map(Number);
  return `${a}.${b}.${(c ?? 0) + 1}`;
}

/** Create or (with force) edit a profile in the global or project scope. Edits bump the patch version. */
export function saveProfile(profile, { scope = 'project', ctx, techs, force = false }) {
  const file = path.join(dirOf(scope, ctx), `${profile.id}.json`);
  const existing = readJson(file, null);
  if (existing && !force) throw new CliError(EXIT.REFUSED, `profile ${profile.id} already exists in the ${scope} scope; use --force to edit it`);
  const next = { id: profile.id, name: profile.name ?? existing?.name ?? profile.id, version: existing ? bump(existing.version) : (profile.version ?? '1.0.0'),
    description: profile.description ?? existing?.description ?? '', technologies: profile.technologies ?? existing?.technologies ?? [], skills: profile.skills ?? existing?.skills ?? [] };
  const problems = validateProfile(next, techs);
  if (problems.length) throw new CliError(EXIT.USAGE, `profile ${profile.id}: ${problems.join('; ')}`);
  writeJson(file, next);
  return { ...next, scope };
}

export function importProfile(file, { scope, ctx, techs, force }) {
  const p = readJson(path.resolve(file));
  if (!p) throw new CliError(EXIT.USAGE, `${file} not found`);
  const problems = validateProfile(p, techs);
  if (problems.length) throw new CliError(EXIT.USAGE, `${file}: ${problems.join('; ')}`);
  const target = path.join(dirOf(scope, ctx), `${p.id}.json`);
  if (fs.existsSync(target) && !force) throw new CliError(EXIT.REFUSED, `profile ${p.id} already exists in the ${scope} scope; use --force`);
  const { scope: _s, ...clean } = p;
  writeJson(target, clean);
  return { ...clean, scope };
}

export function exportProfile(id, ctx) {
  const { scope: _s, ...p } = getProfile(id, ctx);
  return p;
}
