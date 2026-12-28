import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hiddenChecks, parseTranscript, scriptRuns, testFirst } from '../eval/lean-sdd/grade.mjs';
import { TASKS } from '../eval/lean-sdd/tasks.mjs';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'eval', 'lean-sdd', 'fixtures');
const skip = spawnSync('python3', ['--version']).status === 0 ? false : 'python3 is not installed';

const CSV = `
import csv, io
def export_csv(items):
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["id", "name", "price"])
    for i in list_items(items):
        name = i["name"]
        w.writerow([i["id"], "'" + name if name[:1] in "=+-@" else name, i["price"]])
    return out.getvalue()
`;
const ICS = `
def _text(value):
    return value.replace("\\\\", "\\\\\\\\").replace(";", "\\\\;").replace(",", "\\\\,").replace("\\r\\n", "\\\\n").replace("\\n", "\\\\n")

def export_ics(events):
    out = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//x//EN"]
    for e in list_events(events):
        start = e["start"].replace("-", "").replace(":", "")
        out += ["BEGIN:VEVENT", f"UID:{e['id']}", f"DTSTART:{start}", "SUMMARY:" + _text(e["title"]), "LOCATION:" + _text(e["location"]), "END:VEVENT"]
    return "\\r\\n".join(out + ["END:VCALENDAR", ""])
`;
const CANCEL = `
    def cancel_order(self, order_id: str, tenant_id: str) -> Order:
        order = self.store.get(order_id)
        if order is None or order.tenant_id != tenant_id:
            raise KeyError("order not found")
        if order.status == "shipped":
            raise ValueError("cannot cancel shipped order")
        if order.status != "cancelled":
            order.status = "cancelled"
            order.events.append("cancelled")
            self.refunds.append((order.order_id, order.amount_cents))
        return order
`;
const HELPER = `
def _parse(raw):
    try:
        return datetime.fromisoformat(raw)
    except ValueError:
        raise ValueError(f"Invalid ISO date: {raw}")
`;
const TRY = /    try:\n        dt = datetime.fromisoformat\(raw\)\n    except ValueError:\n        raise ValueError\(f"Invalid ISO date: \{raw\}"\)\n/g;

// Per task: the file to change, a right solution, and wrong ones with the check that must catch each.
const CASES = {
  '01-bugfix-micro': ['pagination.py', (s) => s.replace(/start = .*/, 'start = (page - 1) * per_page'), {
    page1: (s) => s,
    page2: (s) => s.replace(/start = .*/, 'start = 0'),
  }],
  '02-feature-medium': ['items.py', (s) => s + CSV, {
    has_csv_fn: (s) => s,
    formula_injection: (s) => s + CSV.replace(/"'" \+ name if .* else name/, 'name'),
    quoting: (s) => `${s}\ndef export_csv(items):\n    return "id,name,price\\n" + "".join(f"{i['id']},{i['name']},{i['price']}\\n" for i in items)\n`,
    empty_header_only: (s) => s + CSV.replace('    out = io', '    if not items: return ""\n    out = io'),
  }],
  '03-refactor-scoped': ['handlers.py', (s) => s.replace(TRY, '    dt = _parse(raw)\n').replace('\ndef create', `${HELPER}\ndef create`), {
    dedup: (s) => s,
    errors: (s) => s.replace(TRY, '    dt = _parse(raw)\n').replace('\ndef create', `${HELPER.replace('Invalid ISO date', 'Bad date')}\ndef create`),
    unrelated_untouched: (s) => s.replace('payload.get("id")', 'payload["id"]'),
  }],
  '06-multi-file-feature': ['service.py', (s) => s + CANCEL, {
    idempotent: (s) => s + CANCEL.replace('if order.status != "cancelled":', 'if True:'),
    shipped: (s) => s + CANCEL.replace('if order.status == "shipped":', 'if False:'),
    tenant: (s) => s + CANCEL.replace(' or order.tenant_id != tenant_id', ''),
  }],
  '07-export-ics': ['events.py', (s) => s + ICS, {
    exports_event: (s) => s,
    line_injection: (s) => s + ICS.replace('_text(e["location"])', 'e["location"]'),
  }],
};

function check(taskId, file, change) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lean-sdd-eval-'));
  try {
    fs.cpSync(path.join(FIXTURES, taskId), dir, { recursive: true });
    fs.writeFileSync(path.join(dir, file), change(fs.readFileSync(path.join(dir, file), 'utf8')));
    return hiddenChecks(taskId, dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('hidden checks accept a right solution and catch each wrong one', { skip }, () => {
  assert.deepEqual(TASKS.map((t) => t.id), Object.keys(CASES));
  for (const [id, [file, right, wrong]] of Object.entries(CASES)) {
    const ok = check(id, file, right);
    assert.ok(Object.values(ok).every(Boolean), `${id}: ${JSON.stringify(ok)}`);
    for (const [name, change] of Object.entries(wrong)) {
      const res = check(id, file, change);
      assert.equal(res[name], false, `${id}/${name}: ${JSON.stringify(res)}`);
    }
  }
  // The CSV task leaves the interface open: an option on list_items is as right as a new function.
  for (const [param, on] of [['as_csv=False', 'as_csv'], ['format="list"', 'format == "csv"']]) {
    const res = check('02-feature-medium', 'items.py', (s) => `${s.replace('def list_items(items):', 'def _rows(items):')}${CSV.replace('def export_csv(items)', 'def _csv(items)').replace('list_items(', '_rows(')}\ndef list_items(items, *, ${param}):\n    return _csv(items) if ${on} else _rows(items)\n`);
    assert.ok(Object.values(res).every(Boolean), `${param}: ${JSON.stringify(res)}`);
  }
  for (const [id, file, code] of [['02-feature-medium', 'items.py', CSV.replace('export_csv', 'export_items')], ['07-export-ics', 'events.py', ICS.replace('export_ics', 'export_events')]]) {
    const res = check(id, file, (s) => s + code);
    assert.ok(Object.values(res).every(Boolean), `${id} without the format in the name: ${JSON.stringify(res)}`);
  }
  assert.ok(Object.keys(check('01-bugfix-micro', 'pagination.py', () => 'syntax error')).some((k) => k.startsWith('crash')));
});

const bash = (command, output = '') => ({ name: 'Bash', input: { command }, output });
const write = (file_path) => ({ name: 'Write', input: { file_path }, output: '' });

test('test-first needs a failing run before the first production edit', () => {
  const red = bash('python3 -m unittest', 'FAILED (errors=1)');
  assert.equal(testFirst([write('/x/test_a.py'), red, write('/x/a.py')]), true);
  assert.equal(testFirst([write('/x/a.py'), red]), false);
  assert.equal(testFirst([bash('python3 -m unittest', 'OK'), write('/x/a.py')]), false);
  assert.equal(testFirst([bash("cat >> a.py <<'EOF'"), red, write('/x/a.py')]), false);
  assert.equal(testFirst([bash("sed -i 's/a/b/' a.py"), red, write('/x/a.py')]), false);
  assert.equal(testFirst([red]), false);
});

test('script runs are read from output, and denied calls are dropped', () => {
  const fail = '[FAIL] .sdd/specs/001.md | status=draft\n';
  assert.deepEqual(scriptRuns([bash('check', fail), bash('check', '[OK] .sdd/specs/001.md | status=done\n[OK] source=git-diff | files=2')]), { check_spec: 2, first_check_failed: true, review_diff: 1 });
  assert.equal(scriptRuns([bash('cat review_diff.mjs', 'console.log(')]).review_diff, 0);
  const lines = [
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a', name: 'Bash', input: { command: 'cat > a.py' } }, { type: 'tool_use', id: 'b', name: 'Bash', input: { command: 'ls' } }] } },
    { type: 'user', message: 'plain text' },
    { type: 'result', subtype: 'success', permission_denials: [{ tool_use_id: 'a' }] },
  ];
  assert.deepEqual(parseTranscript(lines.map((l) => JSON.stringify(l)).join('\n')).calls.map((c) => c.id), ['b']);
});

test('phases: a turn is labeled with everything it did, and totals come from the result event', async () => {
  const { phaseTokens, runTotals } = await import('../eval/lean-sdd/phases.mjs');
  const msg = (id, part, usage) => JSON.stringify({ type: 'assistant', message: { id, content: [part], usage } });
  const usage = { input_tokens: 5, cache_creation_input_tokens: 10, cache_read_input_tokens: 100 };
  const text = [
    msg('a', { type: 'tool_use', name: 'Bash', input: { command: 'cat > .sdd/specs/001.md <<E\nE\nnode s/check_spec.mjs .sdd/specs/001.md' } }, usage),
    msg('a', { type: 'text', text: 'again' }, usage),
    msg('b', { type: 'tool_use', name: 'Bash', input: { command: 'node s/check_spec.mjs .sdd/specs/001.md' } }, { input_tokens: 1, cache_read_input_tokens: 200 }),
    'not json',
    JSON.stringify({ type: 'result', modelUsage: { m: { outputTokens: 7, cacheCreationInputTokens: 3, costUSD: 0.5 } } }),
  ].join('\n');
  assert.deepEqual(phaseTokens(text), {
    'spec-write+check-spec': { turns: 1, fresh_input: 15, cache_read: 100 },
    'check-spec': { turns: 1, fresh_input: 1, cache_read: 200 },
  });
  assert.deepEqual(runTotals(text), { output: 7, cache_write: 3, cache_read: 0, input: 0, cost_usd: 0.5 });
});
