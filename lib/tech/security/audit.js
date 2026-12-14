// Approvals (bound to a content hash) and the append-only audit log.
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { appendJsonLine, CliError, EXIT, nowIso, readJson, writeJson } from '../util.js';

/** Who is acting: OS user + git user.email. Local only — a CLI cannot authenticate users (documented limitation). */
export function identity() {
  let email = null;
  try {
    email = execFileSync('git', ['config', '--get', 'user.email'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch { /* git missing or not configured */ }
  let user = 'unknown';
  try { user = os.userInfo().username; } catch { /* ignore */ }
  return email ? `${user} <${email}>` : user;
}

const approvalsFile = (stateDir) => path.join(stateDir, 'approvals.json');

export function findApproval(stateDir, skill, contentHash) {
  const data = readJson(approvalsFile(stateDir), { approvals: [] });
  return data.approvals.find((a) => a.skill === skill && a.content_hash === contentHash && a.decision === 'approved') ?? null;
}

export function recordApproval(stateDir, { skill, contentHash, reason, policy, assessmentRef, findingsSummary }) {
  if (!reason || reason.trim().length < 8) throw new CliError(EXIT.USAGE, 'an approval needs --reason "<why this is acceptable>" (at least 8 characters)');
  const by = identity();
  if (Array.isArray(policy.approvers) && policy.approvers.length && !policy.approvers.some((a) => by.includes(a))) {
    throw new CliError(EXIT.REFUSED, `${by} is not in the policy's approvers list`);
  }
  const entry = {
    skill, content_hash: contentHash, decision: 'approved', reason: reason.trim(), by, at: nowIso(),
    policy: policy.name, assessment_ref: assessmentRef ?? null, findings_summary: findingsSummary ?? {},
  };
  const data = readJson(approvalsFile(stateDir), { approvals: [] });
  data.approvals = data.approvals.filter((a) => !(a.skill === skill && a.content_hash === contentHash));
  data.approvals.push(entry);
  writeJson(approvalsFile(stateDir), data);
  audit(stateDir, { action: 'approve', skill, content_hash: contentHash, decision: 'approved', reason: entry.reason, by });
  return entry;
}

export function audit(stateDir, event) {
  appendJsonLine(path.join(stateDir, 'audit.log.jsonl'), { at: nowIso(), ...event });
}
