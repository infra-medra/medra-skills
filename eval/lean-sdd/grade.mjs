// Grades one finished run: hidden checks on the code, and the agent's process read from its tool calls.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSpecFile } from '../../catalog-skills/lean-sdd/scripts/check_spec.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export function parseTranscript(text) {
  const calls = [];
  const byId = new Map();
  let result = null;
  for (const line of text.split('\n')) {
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev?.type === 'result') result = ev;
    const content = ev?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (part.type === 'tool_use') {
        const call = { id: part.id, name: part.name, input: part.input ?? {}, output: '' };
        calls.push(call);
        byId.set(part.id, call);
      } else if (part.type === 'tool_result' && byId.has(part.tool_use_id)) {
        byId.get(part.tool_use_id).output = typeof part.content === 'string' ? part.content : JSON.stringify(part.content);
      }
    }
  }
  // A denied call never ran, so nothing it says it does counts.
  const denied = new Set((result?.permission_denials ?? []).map((d) => d.tool_use_id));
  return { calls: calls.filter((c) => !denied.has(c.id)), result };
}

const isTest = (file) => path.basename(file).startsWith('test');

// Python files a call writes, through the file tools or the shell (`cat > x.py`, `tee x.py`, `sed -i … x.py`).
function writtenPy({ name, input }) {
  if (name === 'Edit' || name === 'Write') return /\.py$/.test(input.file_path ?? '') ? [input.file_path] : [];
  if (name !== 'Bash') return [];
  const cmd = input.command ?? '';
  return [...cmd.matchAll(/(?:>>?\s*|\btee\s+(?:-a\s+)?)([\w./-]+\.py)\b/g), ...cmd.matchAll(/\bsed\s+-i\b[^\n;&|]*?([\w./-]+\.py)\b/g)].map((m) => m[1]);
}

// Test-first: a test run failed before the first production edit. A call that edits and tests at once counts as an edit.
export function testFirst(calls) {
  let red = false;
  for (const call of calls) {
    if (writtenPy(call).some((f) => !isTest(f))) return red;
    if (call.name === 'Bash' && /unittest|pytest/.test(call.input.command ?? '') && /FAILED|Error\b/.test(call.output)) red = true;
  }
  return false;
}

// Read from script output, not from commands: a denied call or `cat check_spec.mjs` is not a run.
export function scriptRuns(calls) {
  const out = calls.filter((c) => c.name === 'Bash').map((c) => c.output).join('\n');
  const checks = [...out.matchAll(/\[(OK|FAIL)\] \S+\.md \| status=/g)].map((m) => m[1]);
  return {
    check_spec: checks.length,
    first_check_failed: checks[0] === 'FAIL',
    review_diff: (out.match(/\[(?:OK|FAIL|EMPTY)\] source=git-diff/g) ?? []).length,
  };
}

export function hiddenChecks(taskId, dir) {
  const run = spawnSync('python3', ['-B', path.join(HERE, 'hidden', '_run.py'), path.join(HERE, 'hidden', `${taskId}.py`)], { cwd: dir, encoding: 'utf8', timeout: 60_000 });
  const json = run.stdout?.split('@@').at(-1);
  try { return JSON.parse(json); } catch { return { [`grader: ${(run.stderr || run.error?.message || 'no output').slice(-200)}`]: false }; }
}

function latestSpec(dir) {
  const specs = path.join(dir, '.sdd', 'specs');
  const file = fs.existsSync(specs) ? fs.readdirSync(specs).filter((f) => f.endsWith('.md')).sort().at(-1) : null;
  if (!file) return null;
  const { size, security, status, ok, errors } = checkSpecFile(path.join(specs, file));
  return { size, security, status, ok, errors };
}

// What the code and the files say, whichever tool ran: needs no transcript.
export function gradeFiles(taskId, dir) {
  const hidden = hiddenChecks(taskId, dir);
  const changed = spawnSync('git', ['status', '--porcelain', '-uall'], { cwd: dir, encoding: 'utf8' }).stdout
    .split('\n').filter(Boolean).map((l) => l.slice(3)).filter((f) => !f.startsWith('.sdd/'));
  return {
    // Ended without touching the code, usually to ask something: not a wrong answer, so not a fail either.
    stopped: changed.length === 0,
    pass: Object.keys(hidden).length > 0 && Object.values(hidden).every(Boolean),
    hidden,
    suite: spawnSync('python3', ['-B', '-m', 'unittest'], { cwd: dir, timeout: 60_000 }).status === 0,
    spec: latestSpec(dir),
    constitution: fs.existsSync(path.join(dir, '.sdd', 'constitution.md')),
    changed,
  };
}

export function gradeRun(taskId, dir, transcript) {
  const { calls, result } = parseTranscript(transcript);
  const usage = result?.usage ?? {};
  return {
    ...gradeFiles(taskId, dir),
    finished: result?.subtype === 'success',
    test_first: testFirst(calls),
    scripts: scriptRuns(calls),
    cost_usd: result?.total_cost_usd ?? null,
    input_tokens: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0),
    output_tokens: usage.output_tokens ?? 0,
    turns: result?.num_turns ?? 0,
    steps: calls.length,
    seconds: Math.round((result?.duration_ms ?? 0) / 1000),
    models: Object.keys(result?.modelUsage ?? {}),
    denied: result?.permission_denials?.length ?? 0,
    answer: (result?.result ?? '').slice(-600),
  };
}
