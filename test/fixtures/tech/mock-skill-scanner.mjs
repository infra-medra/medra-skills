#!/usr/bin/env node
// Stand-in for Cisco AI Defense skill-scanner 2.3.3 in tests, mirroring its observed CLI and JSON
// (docs/technology-skills/SECURITY.md §3). The scenario comes from a MOCK:<name> marker in the scanned SKILL.md.
// An optional first argument --log=<file> records each call (the adapter passes no custom environment).
import fs from 'node:fs';
import path from 'node:path';

let argv = process.argv.slice(2);
let log = null;
if (argv[0]?.startsWith('--log=')) { log = argv[0].slice(6); argv = argv.slice(1); }
if (log) fs.appendFileSync(log, `${JSON.stringify({ argv, home: process.env.HOME, cwd: process.cwd(), leaked: process.env.MOCK_SHOULD_NOT_LEAK ?? null })}\n`);

const [cmd, ...rest] = argv;
if (cmd === '--version') { process.stdout.write('skill-scanner 2.3.3\n'); process.exit(0); }
if (cmd !== 'scan') { process.stderr.write('usage: skill-scanner scan …\n'); process.exit(2); }
const NETWORKED = ['--use-llm', '--use-virustotal', '--vt-upload-files', '--use-aidefense', '--use-osv'];
if (rest.some((a) => NETWORKED.includes(a))) { process.stderr.write('networked analyzer requested\n'); process.exit(2); }

const dir = rest[0];
if (!fs.existsSync(dir)) { process.stderr.write(`Error: Directory does not exist: ${dir}\n`); process.exit(1); }
const skill = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
const marker = (skill.match(/MOCK:([a-z-]+)/) ?? [])[1] ?? 'clean';
const report = (findings, extra = {}) => ({
  skill_name: path.basename(dir), skill_path: dir, is_safe: !findings.some((f) => ['CRITICAL', 'HIGH'].includes(f.severity)),
  max_severity: findings[0]?.severity ?? 'SAFE', findings_count: findings.length, findings,
  analyzers_used: ['static_analyzer', 'bytecode', 'pipeline', 'correlation', ...(rest.includes('--use-behavioral') ? ['behavioral_analyzer'] : [])], ...extra,
});
const finding = (severity, category, rule) => ({ id: `${rule}_1`, rule_id: rule, category, severity, title: `${category} detected`, description: `mock ${rule}`, file_path: 'SKILL.md', line_number: 6, analyzer: 'static' });
const out = (doc) => { process.stdout.write(`${JSON.stringify(doc)}\n`); process.exit(0); };

switch (marker) {
  case 'critical': out(report([finding('CRITICAL', 'prompt_injection', 'YARA_prompt_injection_generic')])); break;
  case 'high': out(report([finding('HIGH', 'command_injection', 'CORRELATED_NETWORK_EXECUTION_FLOW')])); break;
  case 'medium': out(report([finding('MEDIUM', 'tool_chaining_abuse', 'YARA_tool_chaining_abuse_generic')])); break;
  case 'low': out(report([finding('LOW', 'policy_violation', 'LOW_RULE')])); break;
  case 'info': out(report([finding('INFO', 'informational', 'INFO_RULE')])); break;
  case 'childproc': out(report([finding('CRITICAL', 'command_injection', 'COMMAND_INJECTION_JS_CHILD_PROCESS')])); break;
  case 'unscored': out(report([finding('WEIRD', 'brand_new', 'NEW_RULE')])); break;
  case 'error': process.stderr.write('Error: analyzer crashed\n'); process.exit(1); break;
  case 'timeout': setTimeout(() => out(report([])), 20_000); break;
  case 'garbage': process.stdout.write('not json\n'); process.exit(0); break;
  case 'schema': out({ results: [] }); break;
  case 'unsafe-empty': out({ ...report([]), is_safe: false }); break;
  default: out(report([]));
}
