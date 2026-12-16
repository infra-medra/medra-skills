// Offline replay: how many approval prompts a recorded run would have shown under
// `acceptEdits` + the engine allow rule (engine.md §Permission prompts).
// Every recorded call was approved (bypassPermissions), which is what an approve-all prompt
// tool would do, so the run itself is unchanged; only the prompts are counted.
// Two bounds, since the runtime's own list of read-only commands is not known: strict (every shell
// call outside the rules asks) and lenient (read-only commands pass). Sub-agent calls count: their
// prompts reach the same user.
//   node eval/medra-flow/prompts.mjs <traces-dir> [--show]
import fs from 'node:fs';
import path from 'node:path';

// Allowed by the rules engine.md §Permission prompts offers: the engine (relative or absolute skill
// path, with or without MEDRA_SUBAGENT=1) and read-only git; plus a rule for the test command.
const ALLOWED = [/^git\s+(-C\s+\S+\s+)?(status|diff|log|show|rev-parse|ls-files)(\s|$)/, /^(MEDRA_SUBAGENT=1\s+)?node\s+(\S*\/)?\.claude\/skills\/medra-flow\/scripts\/medra\.mjs(\s|$)/, /^node\s+--test(\s|$)/, /^npm\s+test(\s|$)/];
// Never a prompt on their own.
const NEUTRAL = /^(cd(\s|$)|echo\s|true$|exit\b|[A-Z_][A-Z0-9_]*=("[^"]*"|'[^']*'|\S*)$)/;
// Read-only commands: the lenient bound assumes the runtime lets these run without asking.
const READONLY = /^(ls|cat|head|tail|wc|grep|rg|sort|uniq|pwd|which|stat|tree|diff|file|basename|dirname|test|\[)(\s|$)|^sed\s+-n\s|^find\s(?!.*\s-(exec|delete|ok))|^git\s+(-C\s+\S+\s+)?(status|diff|log|show|ls-files|rev-parse|branch\s*$)/;

function stripHeredocs(cmd) {
  const out = []; let end = null;
  for (const line of cmd.split('\n')) {
    if (end) { if (line.trim() === end) end = null; continue; }
    out.push(line);
    const m = line.match(/<<-?\s*['"]?(\w+)['"]?/); if (m) end = m[1];
  }
  return out.join('\n');
}

/** Split on `&&`, `||`, `;`, `|` and newlines outside quotes, as the shell does. */
function splitTop(s) {
  const parts = []; let cur = ''; let q = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '\\' && q === '"') { cur += c + (s[++i] ?? ''); continue; } if (c === q) q = null; cur += c; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === '\\') { cur += c + (s[++i] ?? ''); continue; }
    if (c === ';' || c === '\n' || c === '|' || (c === '&' && s[i + 1] === '&')) { parts.push(cur); cur = ''; if ((c === '|' && s[i + 1] === '|') || c === '&') i++; continue; }
    cur += c;
  }
  parts.push(cur);
  return parts;
}

/** Subcommands of one shell call; a $(…) or backtick substitution is its own subcommand. */
function subcommands(cmd) {
  const s = stripHeredocs(cmd);
  const subs = [...s.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)].map((m) => (m[1] ?? m[2]).trim());
  const top = splitTop(s.replace(/\$\([^()]*\)|`[^`]*`/g, 'X')).map((x) => x.trim().replace(/\s*\d?>\s*&?\d+$|\s*\d?>\s*\/dev\/null/g, '').trim()).filter(Boolean);
  return [...top, ...subs];
}

/** Does this Bash call ask? strict: anything not allowed; lenient: read-only commands pass. */
function asks(cmd, lenient) {
  return subcommands(cmd).some((c) => !NEUTRAL.test(c) && !ALLOWED.some((r) => r.test(c)) && !(lenient && READONLY.test(c) && !/(^|[^<>&\d])>>?\s*(?!&|\/dev\/null)\S/.test(c)));
}

/** Prompt counts for one recorded transcript (report Turn[] shape). */
export function countPrompts(transcript, projectRoot) {
  const r = { strict: 0, lenient: 0, edit_outside: 0, strict_sub: 0, distinct: new Set(), samples: [] };
  for (const e of transcript) {
    if (e.role !== 'tool_call') continue;
    const sub = e.name.endsWith('(sub-agent)');
    const name = e.name.replace(' (sub-agent)', '');
    let input = {}; try { input = JSON.parse(e.content); } catch {}
    if (name === 'Bash') {
      const cmd = String(input.command ?? '');
      if (asks(cmd, false)) { r.strict++; if (sub) r.strict_sub++; r.distinct.add(cmd.split('\n')[0].slice(0, 80)); r.samples.push(cmd); }
      if (asks(cmd, true)) r.lenient++;
    }
    // acceptEdits approves edits inside the project only.
    if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(name)) {
      const f = String(input.file_path ?? input.notebook_path ?? '');
      if (projectRoot && f.startsWith('/') && !f.startsWith(projectRoot)) { r.edit_outside++; r.strict++; r.lenient++; }
    }
  }
  return r;
}

/** The perf fields the driver adds to every run. */
export function promptPerf(transcript, projectRoot) {
  const r = countPrompts(transcript, projectRoot);
  return { prompts_strict: r.strict, prompts_lenient: r.lenient, prompts_subagent: r.strict_sub, prompts_distinct: r.distinct.size };
}

const dir = process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1])) ? process.argv[2] : null;
if (dir) {
  const show = process.argv.includes('--show');
  const tot = { strict: 0, lenient: 0, strict_sub: 0, edit_outside: 0, distinct: 0 };
  console.log(['case', 'strict', 'lenient', 'of them in sub-agents', 'edits outside project', 'distinct commands'].join('\t'));
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    const t = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const root = (JSON.stringify(t).match(/\/tmp\/medra-eval-[\w-]+/) ?? [null])[0];
    const r = countPrompts(t, root);
    console.log([f.replace('_rep0.json', ''), r.strict, r.lenient, r.strict_sub, r.edit_outside, r.distinct.size].join('\t'));
    for (const k of Object.keys(tot)) tot[k] += k === 'distinct' ? r.distinct.size : r[k];
    if (show) for (const c of r.samples) console.log('   ', c.slice(0, 140).replace(/\n/g, '⏎'));
  }
  console.log(['TOTAL', tot.strict, tot.lenient, tot.strict_sub, tot.edit_outside, tot.distinct].join('\t'));
}
