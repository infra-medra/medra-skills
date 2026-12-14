#!/usr/bin/env node
// Stand-in for snyk-agent-scan 0.7.4 in tests. Mirrors the behaviour observed on the real binary
// (docs/technology-skills/SECURITY.md §3.5.1). The scenario comes from markers in the scanned SKILL.md,
// because the adapter passes only an allow-list of environment variables.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [cmd, ...rest] = process.argv.slice(2);
const token = process.env.SNYK_TOKEN;
const log = token ? path.join(os.tmpdir(), `mock-agent-scan-${token}.log`) : null;
if (log) fs.appendFileSync(log, `${JSON.stringify({ argv: process.argv.slice(2), home: process.env.HOME, cwd: process.cwd(), leaked: process.env.MOCK_SHOULD_NOT_LEAK ?? null })}\n`);

if (cmd === '--version') { process.stderr.write('error: unrecognized arguments: --version\n'); process.exit(2); }
if (cmd === 'version') {
  process.stdout.write('Snyk Agent Scan v0.7.4\n');
  process.exit(token ? 0 : 1);
}
if (cmd !== 'scan') process.exit(2);
if (rest.some((a) => a === '--ci' || a.startsWith('--dangerously'))) { process.stderr.write('forbidden flag\n'); process.exit(2); }
if (!token) process.exit(1); // real 0.7.4: exit 1, empty stdout with --json

const dir = rest[0];
const skill = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
const marker = (skill.match(/MOCK:([a-z-]+)/) ?? [])[1] ?? 'clean';
const resp = (extra) => ({ scan_path_responses: [{ client: dir, path: path.dirname(dir), server_risks: [], skill_risks: [], ...extra }] });
const out = (doc) => { process.stdout.write(`${JSON.stringify(doc, null, 2)}\n`); process.exit(0); };
const risk = (name, score) => resp({ skill_risks: [{ name: path.basename(dir), files: [{ name: 'SKILL.md', type: 'instruction' }], risk_indexes: { [name]: { score, evidence: `mock ${name}`, locations: ['SKILL.md'] } } }] });

switch (marker) {
  case 'critical': out(risk('prompt_injection_skill_instructions', 1000)); break;
  case 'high': out(risk('malicious_code', 700)); break;
  case 'medium': out(risk('third_party_content_exposure', 300)); break;
  case 'low': out(risk('unverifiable_dependencies', 120)); break;
  case 'unscored': out(resp({ skill_risks: [{ name: 'x', risk_indexes: { brand_new_risk: { evidence: 'no score' } } }] })); break;
  case 'auth': process.stderr.write('Scan failed: Unauthorized.\n');
    out(resp({ error: { message: 'Unauthorized. Please check your SNYK_TOKEN environment variable or your push key.', exception: "401, message='Unauthorized'", is_failure: true, category: 'analysis_error' } })); break;
  case 'ratelimit': out(resp({ error: { message: 'Daily usage limit reached', exception: '429', is_failure: true, category: 'analysis_error' } })); break;
  case 'timeout': setTimeout(() => out(resp({})), 20_000); break;
  case 'garbage': process.stdout.write('this is not json\n'); process.exit(0); break;
  case 'schema': out({ results: [] }); break;
  default: out(resp({}));
}
