// SkillSecurityPolicy: turns findings + context into allow | approve | block.
// Policies come only from built-ins, the user's file, the project (tighten-only) and the admin file (wins).
// Nothing a source or a skill ships can change them.
import path from 'node:path';
import { CliError, EXIT, globalHome, projectHome, readJson } from '../util.js';

const RANK = { allow: 0, approve: 1, block: 2 };
const SEVERITIES = ['critical', 'high', 'medium', 'unknown', 'low', 'info'];
const PERMISSIVE = ['MIT', 'MIT-0', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', '0BSD', 'CC0-1.0', 'Unlicense', 'MPL-2.0'];

export const BUILTIN = {
  standard: {
    name: 'standard',
    on: { critical: 'block', high: 'block', medium: 'approve', unknown: 'approve', low: 'allow', info: 'allow', scanner_failure: 'block', no_scanner: 'block' },
    licenses: { allow: PERMISSIVE, other: 'approve', unknown: 'approve' },
    trust: { vendor: 'allow', 'vendor-sample': 'allow', community: 'allow', private: 'allow' },
    approvers: null,
    exceptions: [],
  },
  strict: {
    name: 'strict',
    on: { critical: 'block', high: 'block', medium: 'block', unknown: 'block', low: 'approve', info: 'allow', scanner_failure: 'block', no_scanner: 'block' },
    licenses: { allow: PERMISSIVE, other: 'block', unknown: 'block' },
    trust: { vendor: 'allow', 'vendor-sample': 'approve', community: 'approve', private: 'allow' },
    approvers: null,
    exceptions: [],
  },
};

const merge = (base, over) => ({
  ...base, ...over,
  on: { ...base.on, ...(over.on ?? {}) },
  licenses: { ...base.licenses, ...(over.licenses ?? {}) },
  trust: { ...base.trust, ...(over.trust ?? {}) },
});

/** Raise `base` toward `over` only where `over` is stricter. */
function tighten(base, over) {
  const out = structuredClone(base);
  for (const group of ['on', 'licenses', 'trust']) {
    for (const [k, v] of Object.entries(over[group] ?? {})) {
      if (group === 'licenses' && k === 'allow') continue;
      if (RANK[v] !== undefined && RANK[v] > (RANK[out[group][k]] ?? -1)) out[group][k] = v;
    }
  }
  if (Array.isArray(over.licenses?.allow)) out.licenses.allow = out.licenses.allow.filter((l) => over.licenses.allow.includes(l));
  return out;
}

/**
 * Effective policy. `requested` (--security) may select standard|strict|custom but can never loosen what the
 * admin file sets. Returns { policy, notes }.
 */
export function loadPolicy({ requested, projectRoot = process.cwd(), env = process.env } = {}) {
  const notes = [];
  const user = readJson(path.join(globalHome(env), 'policy.json'), null);
  const admin = env.MEDRA_SKILLS_POLICY ? readJson(env.MEDRA_SKILLS_POLICY, null) : null;
  if (env.MEDRA_SKILLS_POLICY && !admin) throw new CliError(EXIT.ENV, `admin policy ${env.MEDRA_SKILLS_POLICY} not found`);
  const project = readJson(path.join(projectHome(projectRoot), 'policy.json'), null);

  const pick = (name) => {
    if (name === 'custom') {
      const custom = admin ?? user;
      if (!custom) throw new CliError(EXIT.USAGE, '--security custom needs a policy file (~/.medra-skills/policy.json or MEDRA_SKILLS_POLICY)');
      return merge(BUILTIN[custom.extends ?? 'standard'] ?? BUILTIN.standard, { ...custom, name: 'custom' });
    }
    if (!BUILTIN[name]) throw new CliError(EXIT.USAGE, `--security must be standard, strict or custom, got ${name}`);
    return structuredClone(BUILTIN[name]);
  };

  let policy = pick(requested ?? admin?.default ?? user?.default ?? 'standard');
  if (user && !requested && user.on) policy = merge(policy, user);
  if (project) {
    const tightened = tighten(policy, project);
    if (JSON.stringify(tightened) !== JSON.stringify(policy)) notes.push('project policy tightened the effective policy');
    const loosening = ['on', 'trust', 'licenses'].some((g) => Object.entries(project[g] ?? {}).some(([k, v]) => RANK[v] !== undefined && RANK[v] < (RANK[policy[g][k]] ?? 0)));
    if (loosening) notes.push('project policy tried to loosen rules; ignored (only the admin policy can)');
    policy = tightened;
  }
  if (admin) {
    policy = requested && requested !== 'custom' ? tighten(merge(policy, admin), policy) : merge(policy, admin);
    policy.admin = true;
  }
  return { policy, notes };
}

/**
 * Decide on one skill.
 * ctx: { findings, scannerResults: [{status}], scannersConfigured, trust, license: {id}, approval, skill, contentHash, sourceId }
 * → { outcome: allow|approve|block, reasons: [...], basis }
 */
export function decide(policy, ctx) {
  const reasons = [];
  let outcome = 'allow';
  const raise = (to, why) => {
    reasons.push({ outcome: to, why });
    if (RANK[to] > RANK[outcome]) outcome = to;
  };

  const exception = (policy.exceptions ?? []).find((e) => e.skill === ctx.skill && e.content_hash === ctx.contentHash);
  if (!ctx.scannersConfigured) raise(policy.on.no_scanner, 'no external scanner configured');
  for (const r of ctx.scannerResults ?? []) if (r.status !== 'ok') raise(policy.on.scanner_failure, `scanner ${r.scanner}: ${r.status}${r.reason ? ` (${r.reason})` : ''}`);
  const counts = {};
  for (const fnd of ctx.findings ?? []) counts[fnd.severity] = (counts[fnd.severity] ?? 0) + 1;
  for (const sev of SEVERITIES) if (counts[sev]) raise(policy.on[sev] ?? 'approve', `${counts[sev]} ${sev} finding(s)`);
  const lic = ctx.license?.id;
  if (!lic) raise(policy.licenses.unknown, 'license unknown');
  else if (!policy.licenses.allow.includes(lic)) raise(policy.licenses.other, `license ${lic} not in the allow list`);
  raise(policy.trust[ctx.trust] ?? 'approve', `source trust ${ctx.trust}`);

  if (exception) return { outcome: 'allow', reasons, basis: 'admin-exception' };
  if (outcome === 'approve' && ctx.approval) return { outcome: 'allow', reasons, basis: 'approval' };
  // Findings that block can only be lifted by an admin exception, never by a local approval.
  return { outcome, reasons: reasons.filter((r) => r.outcome !== 'allow' || outcome === 'allow'), basis: 'policy' };
}

export function summarize(findings) {
  const s = {};
  for (const f of findings) s[f.severity] = (s[f.severity] ?? 0) + 1;
  return s;
}
