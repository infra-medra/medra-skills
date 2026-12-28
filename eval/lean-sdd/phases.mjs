// Where do a run's tokens go? Splits one stream-json transcript into lean-sdd phases.
// Usage: node eval/lean-sdd/phases.mjs <transcript.jsonl>...   (use a run's `.jsonl` from the eval output folder)
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const PHASES = [
  ['skill-load', (c) => c.name === 'Skill' || (c.name === 'Read' && /\/(SKILL|ats|scripts|review-security|spec-template|constitution-template)\.md$/.test(c.input.file_path ?? '') && /lean-sdd|skills/.test(c.input.file_path ?? ''))],
  ['constitution', (c) => /init_constitution|constitution\.md/.test(JSON.stringify(c.input))],
  ['learnings', (c) => /learn\.mjs|learnings\.md/.test(JSON.stringify(c.input))],
  ['check-spec', (c) => /check_spec\.mjs/.test(c.input.command ?? '')],
  ['review', (c) => /review_diff\.mjs/.test(c.input.command ?? '')],
  ['spec-write', (c) => /\.sdd\/specs\//.test(JSON.stringify(c.input))],
  ['handoff', (c) => /handoff/.test(JSON.stringify(c.input))],
  ['tests', (c) => c.name === 'Bash' && /unittest|pytest|npm test|node --test/.test(c.input.command ?? '')],
  ['implement', (c) => ['Edit', 'Write', 'MultiEdit'].includes(c.name)],
  ['explore', (c) => ['Read', 'Grep', 'Glob', 'Bash'].includes(c.name)],
];

export function classify(calls) {
  for (const [phase, test] of PHASES) if (calls.some(test)) return phase;
  return 'text-only';
}

// One assistant message arrives once per content block, with the same id and usage: count each id once.
// Context re-read from cache (cache_read) is reported apart: it grows with every turn, so it measures how long the run is.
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
    const row = (out[classify(calls)] ??= { turns: 0, fresh_input: 0, output: 0, cache_read: 0 });
    row.turns += 1;
    row.fresh_input += (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
    row.output += usage.output_tokens ?? 0;
    row.cache_read += usage.cache_read_input_tokens ?? 0;
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = process.argv.slice(2);
  if (files.length === 0) { console.error('usage: phases.mjs <transcript.jsonl>...'); process.exit(2); }
  const total = {};
  for (const file of files) {
    for (const [phase, r] of Object.entries(phaseTokens(fs.readFileSync(file, 'utf8')))) {
      const t = (total[phase] ??= { turns: 0, fresh_input: 0, output: 0, cache_read: 0 });
      for (const k of Object.keys(t)) t[k] += r[k];
    }
  }
  console.log(`| phase | turns | fresh input | output | cache read |\n|---|---|---|---|---|`);
  for (const [phase, r] of Object.entries(total).sort((a, b) => b[1].cache_read - a[1].cache_read)) {
    console.log(`| ${phase} | ${r.turns} | ${r.fresh_input} | ${r.output} | ${r.cache_read} |`);
  }
  console.log(`\n${files.length} run(s). A turn goes to the first matching phase in the order listed in the script.`);
}
