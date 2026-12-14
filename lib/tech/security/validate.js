// SkillSecurityValidationService: materialize → hash → static checks → stage → external scanners → policy.
// Nothing reaches an agent directory from here; the install engine copies from the returned staged copy only
// when the decision is `allow`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CliError, contentHash, EXIT, globalHome, readJson, writeJson } from '../util.js';
import { audit, findApproval } from './audit.js';
import { decide, summarize } from './policy.js';
import { createCiscoSkillScanner, ID as CISCO } from './cisco-skill-scanner.js';
import { resolveInternalLink, resolveLicense, staticChecks } from './static-checks.js';

const configFile = (env) => path.join(globalHome(env), 'config.json');

export function loadConfig(env = process.env) {
  const cfg = readJson(configFile(env), {});
  const security = cfg.security ?? {};
  const scanners = security.scanners ?? { [CISCO]: {} };
  return { ...cfg, security: { ...security, scanners } };
}

export function saveConsent(env, scannerId) {
  const cfg = readJson(configFile(env), {});
  cfg.security ??= {};
  cfg.security.consent ??= {};
  cfg.security.consent[scannerId] = { accepted: true, at: new Date().toISOString() };
  writeJson(configFile(env), cfg);
}

/** Scanner instances from config. Only known providers; unknown ids are an error, not silently skipped. */
export function createScanners(config, env = process.env) {
  return Object.entries(config.security.scanners).map(([id, cfg]) => {
    if (id === CISCO) return createCiscoSkillScanner(cfg, env);
    if (id === 'snyk-agent-scan') throw new CliError(EXIT.ENV, `Snyk Agent Scan support was removed (it needs a Snyk account and sends skills to Snyk's API); replace "snyk-agent-scan" with "${CISCO}" in ${configFile(env)}`);
    throw new CliError(EXIT.ENV, `unknown scanner in config: ${id}`);
  });
}

/** Files as they will be installed: internal symlinks become copies; unsafe entries are dropped (and reported). */
export function materialize(files) {
  const byRel = new Map(files.map((f) => [f.rel, f]));
  const out = [];
  for (const f of files) {
    if (f.kind === 'file' || f.kind === 'executable') out.push({ rel: f.rel, content: f.content, exec: f.kind === 'executable' });
    else if (f.kind === 'symlink') {
      const to = resolveInternalLink(f.rel, f.target);
      const target = to && byRel.get(to);
      if (target && (target.kind === 'file' || target.kind === 'executable')) out.push({ rel: f.rel, content: target.content, exec: target.kind === 'executable' });
    }
  }
  return out;
}

/** Write the materialized files into a fresh private temp dir: <root>/<name>/... */
export function stage(name, installFiles) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'medra-stage-'));
  fs.chmodSync(root, 0o700);
  const dir = path.join(root, name);
  for (const f of installFiles) {
    const full = path.join(dir, ...f.rel.split('/'));
    if (!full.startsWith(dir + path.sep)) throw new CliError(EXIT.REFUSED, `refusing to stage ${f.rel}`);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, f.content, { mode: f.exec ? 0o755 : 0o644 });
  }
  return { root, dir, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

/**
 * Assess one skill.
 * input: { name, files (from readSkillFiles), source: { id, trust, license }, ref }
 * opts:  { policy, stateDir, env, scanners, consent(scanner) → bool, keepStaged }
 */
export function assessSkill(input, opts) {
  const { name, files, source } = input;
  const { policy, stateDir, env = process.env, scanners = [], consent = () => false } = opts;
  const installFiles = materialize(files);
  const hash = contentHash(installFiles.map((f) => ({ rel: f.rel, content: f.content })));
  const findings = staticChecks(files);
  const license = resolveLicense(files, source.license);
  const scannerResults = [];
  const reportRefs = [];
  let staged = null;
  // Reports (and the scan cache) live only in the user's global home: a project could commit a forged report.
  const reportsRoot = globalHome(env);

  const refuse = findings.some((f) => f.severity === 'critical');
  if (!refuse) {
    staged = stage(name, installFiles);
    for (const scanner of scanners) {
      const hasCache = readJson(path.join(reportsRoot, 'reports', `${hash.slice(7, 19)}-${scanner.id}.json`), null)?.status === 'ok';
      // Consent is needed only for scanners that send content off this machine.
      if (scanner.remote && !hasCache && !consent(scanner)) {
        staged.cleanup();
        throw new CliError(EXIT.NEEDS_APPROVAL, `${scanner.id}: ${scanner.transmits}. Re-run with --yes to accept (recorded in ${configFile(env)}).`);
      }
      // Same content already analysed successfully by this scanner: reuse, never re-send it.
      const cacheRef = path.join('reports', `${hash.slice(7, 19)}-${scanner.id}.json`);
      const cached = readJson(path.join(reportsRoot, cacheRef), null);
      if (cached && cached.status === 'ok' && cached.content_hash === hash) {
        scannerResults.push({ scanner: cached.scanner, scanner_version: cached.scanner_version, status: 'ok', reason: 'cached result for this content hash', scanned_at: cached.scanned_at });
        findings.push(...(cached.findings ?? []));
        reportRefs.push(cacheRef);
        continue;
      }
      const r = scanner.scan(staged.dir, { contentHash: hash });
      scannerResults.push({ scanner: r.scanner, scanner_version: r.scanner_version, status: r.status, reason: r.reason ?? null, scanned_at: r.scanned_at });
      findings.push(...r.findings);
      if (r.raw) {
        const ref = path.join('reports', `${hash.slice(7, 19)}-${r.scanner}.json`);
        writeJson(path.join(reportsRoot, ref), { skill: name, content_hash: hash, ...r });
        reportRefs.push(ref);
      }
    }
  }
  // Approvals are the user's own (global home): a cloned project must not be able to pre-approve its skills.
  const approval = findApproval(reportsRoot, name, hash);
  const decision = decide(policy, {
    findings, scannerResults, scannersConfigured: scanners.length > 0, trust: source.trust, license,
    approval, skill: name, contentHash: hash,
  });
  if (refuse) decision.outcome = 'block';
  const result = {
    name, content_hash: hash, source: source.id, ref: input.ref ?? null, license, findings, findings_summary: summarize(findings),
    scanners: scannerResults, decision, approval, report_refs: reportRefs, files: installFiles,
    staged: opts.keepStaged && decision.outcome === 'allow' ? staged : null,
  };
  if (staged && !result.staged) staged.cleanup();
  if (stateDir) {
    audit(stateDir, {
      action: 'assess', skill: name, source: source.id, ref: input.ref ?? null, content_hash: hash, decision: decision.outcome,
      decision_basis: decision.basis, policy: policy.name, scanners: scannerResults, findings_summary: result.findings_summary,
    });
  }
  return result;
}
