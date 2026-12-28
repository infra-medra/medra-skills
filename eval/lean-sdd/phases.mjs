// Where do a run's tokens go? Splits one stream-json transcript into lean-sdd phases.
// Usage: node eval/lean-sdd/phases.mjs <transcript.jsonl>...   (use a run's `.jsonl` from the eval output folder)
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const writesSpec = (c) => (['Edit', 'Write'].includes(c.name) && /\.sdd\/specs\//.test(c.input.file_path ?? '')) || />\s*["']?[^\s"']*\.sdd\/specs\//.test(c.input.command ?? '');

const PHASES = [
  ['skill-load', (c) => c.name === 'Skill' || (c.name === 'Read' && /lean-sdd\/(SKILL|references\/[\w-]+)\.md$/.test(c.input.file_path ?? ''))],
  ['constitution', (c) => /init_constitution/.test(c.input.command ?? '') || /constitution\.md$/.test(c.input.file_path ?? '')],
  ['learnings', (c) => /learn\.mjs|learnings\.md/.test(c.input.command ?? c.input.file_path ?? '')],
  ['spec-write', writesSpec],
  ['check-spec', (c) => /check_spec\.mjs/.test(c.input.command ?? '')],
  ['review', (c) => /review_diff\.mjs/.test(c.input.command ?? '')],
  ['handoff', (c) => /handoff/.test(c.input.command ?? c.input.file_path ?? '')],
  ['tests', (c) => c.name === 'Bash' && /unittest|pytest|npm test|node --test/.test(c.input.command ?? '')],
  ['implement', (c) => ['Edit', 'Write', 'MultiEdit'].includes(c.name) && !writesSpec(c)],
  ['explore', (c) => ['Read', 'Grep', 'Glob'].includes(c.name)],
];

// A turn often does several things at once, so it is labeled with all of them: giving it to one phase would charge that phase for the rest.
export function classify(calls) {
  const found = PHASES.filter(([, test]) => calls.some(test)).map(([phase]) => phase);
  if (found.length) return found.join('+');
  return calls.length ? 'other-command' : 'text-only';
}

// One assistant message arrives once per content block, with the same id and usage: count each id once.
// Output tokens are not reported here: the usage on an assistant event is taken while the message is still streaming.
export function phaseTokens(text) {
  const turns = new Map();
  for (const line of text.split('\n')) {
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev?.type !== 'assistant' || !ev.message?.id) continue;
    const t = turns.get(ev.message.id) ?? { calls: [], usage: {} };
    for (const part of ev.message.content ?? []) if (part.type === 'tool_use') t.calls.push({ name: part.name, input: part.input ?? {} });
    t.usage = ev.message.usage ?? t.usage;
    turns.set(ev.message.id, t);
  }
  const out = {};
  for (const { calls, usage } of turns.values()) {
    const row = (out[classify(calls)] ??= { turns: 0, fresh_input: 0, cache_read: 0 });
    row.turns += 1;
    row.fresh_input += (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
    row.cache_read += usage.cache_read_input_tokens ?? 0;
  }
  return out;
}

// Whole-run totals from the final `result` event, which is where output tokens and price are right.
export function runTotals(text) {
  const totals = { output: 0, cache_write: 0, cache_read: 0, input: 0, cost_usd: 0 };
  for (const line of text.split('\n')) {
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev?.type !== 'result') continue;
    for (const u of Object.values(ev.modelUsage ?? {})) {
      totals.output += u.outputTokens ?? 0;
      totals.cache_write += u.cacheCreationInputTokens ?? 0;
      totals.cache_read += u.cacheReadInputTokens ?? 0;
      totals.input += u.inputTokens ?? 0;
      totals.cost_usd += u.costUSD ?? 0;
    }
  }
  return totals;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = process.argv.slice(2);
  if (files.length === 0) { console.error('usage: phases.mjs <transcript.jsonl>...'); process.exit(2); }
  const total = {};
  const sum = {};
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const [phase, r] of Object.entries(phaseTokens(text))) {
      const t = (total[phase] ??= { turns: 0, fresh_input: 0, cache_read: 0 });
      for (const k of Object.keys(t)) t[k] += r[k];
    }
    for (const [k, v] of Object.entries(runTotals(text))) sum[k] = (sum[k] ?? 0) + v;
  }
  console.log('| per run | output | cache write | cache read | input | cost |\n|---|---|---|---|---|---|');
  const mean = (k) => Math.round(sum[k] / files.length);
  console.log(`| mean | ${mean('output')} | ${mean('cache_write')} | ${mean('cache_read')} | ${mean('input')} | $${(sum.cost_usd / files.length).toFixed(4)} |`);
  console.log('\n| phases done in the turn | turns | fresh input | cache read |\n|---|---|---|---|');
  for (const [phase, r] of Object.entries(total).sort((a, b) => b[1].fresh_input - a[1].fresh_input)) {
    console.log(`| ${phase} | ${r.turns} | ${r.fresh_input} | ${r.cache_read} |`);
  }
  console.log(`\n${files.length} run(s).`);
}
