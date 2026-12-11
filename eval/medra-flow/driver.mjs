// Drives one case through Claude Code headless: the first prompt, then the scripted user's replies
// via --resume, turn by turn. Returns the transcript (report Turn[] shape), usage and perf fields.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const BASE_FLAGS = ['--output-format', 'stream-json', '--verbose', '--setting-sources', 'project', '--strict-mcp-config', '--permission-mode', 'bypassPermissions'];

/** Run `claude -p` once; resolves with the parsed stream-json events. */
export function claude(args, { cwd, input, timeoutMs, env = {} }) {
  return new Promise((resolve, reject) => {
    const e = { ...process.env, ...env };
    delete e.MEDRA_SUBAGENT;
    delete e.CLAUDECODE; // a nested session must not believe it runs inside this one
    const p = spawn('claude', args, { cwd, env: e, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { p.kill('SIGTERM'); const x = new Error(`claude turn exceeded ${timeoutMs / 1000}s`); x.failure_class = 'timeout'; reject(x); }, timeoutMs);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (x) => { clearTimeout(timer); reject(x); });
    p.on('close', (code) => {
      clearTimeout(timer);
      const events = out.split('\n').filter((l) => l.trim()).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
      if (!events.some((ev) => ev.type === 'result')) {
        const x = new Error(`claude exited ${code} without a result: ${err.slice(0, 500)}`);
        x.failure_class = 'harness';
        return reject(x);
      }
      resolve(events);
    });
    p.stdin.end(input ?? '');
  });
}

const textOf = (content) => (typeof content === 'string' ? content : (content ?? []).map((c) => (c.type === 'text' ? c.text : c.type === 'tool_reference' ? `[${c.tool_name}]` : '')).join('\n'));

/** The last assistant text of a turn in the main session (not a sub-agent's). */
export function lastText(events) {
  const res = events.find((e) => e.type === 'result');
  if (res?.result) return res.result;
  const msgs = events.filter((e) => e.type === 'assistant' && !e.parent_tool_use_id);
  for (let i = msgs.length - 1; i >= 0; i--) {
    const t = textOf(msgs[i].message.content.filter((c) => c.type === 'text'));
    if (t.trim()) return t;
  }
  return '';
}

/** What the agent ended its turn on: a gate, a question, or done. */
export function classify(text) {
  if (/\|\s*Gate\b/.test(text) || /\bApprove\b[\s\S]{0,400}\bRequest changes\b/i.test(text) || /\bAprovar\b[\s\S]{0,400}\b(Pedir|Solicitar) (mudanças|alterações)\b/i.test(text)) return 'gate';
  if (/\?\s*(\*\*)?\s*$/.test(text.trim()) || /\?\s*\n/.test(text.slice(-600))) return 'question';
  return 'done';
}

/**
 * Run the conversation. `replies`: [{ on: 'gate'|'question'|'any', text, approves?, once? }] — the first
 * rule matching the turn's end is sent and (when once, the default) consumed. Stops when no rule applies.
 */
export async function converse({ cwd, prompt, replies = [], maxTurns = 6, model, turnTimeoutMs = 1_200_000 }) {
  const sessionId = randomUUID();
  const pending = replies.map((r) => ({ once: true, ...r }));
  const turns = [];
  let message = prompt;
  for (let i = 0; i < maxTurns; i++) {
    const args = ['-p', ...BASE_FLAGS, ...(model ? ['--model', model] : []), ...(i === 0 ? ['--session-id', sessionId] : ['--resume', sessionId])];
    const t0 = Date.now();
    const events = await claude(args, { cwd, input: message, timeoutMs: turnTimeoutMs });
    const end = classify(lastText(events));
    turns.push({ user: message, events, end, seconds: (Date.now() - t0) / 1000 });
    const k = pending.findIndex((r) => r.on === 'any' || r.on === end);
    if (end === 'done' || k < 0) break;
    const rule = pending[k];
    if (rule.once) pending.splice(k, 1);
    turns[turns.length - 1].reply = rule;
    message = rule.text;
  }
  return summarize(turns);
}

function summarize(turns) {
  const transcript = [];
  const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const models = new Set();
  let cost = 0;
  let toolCalls = 0;
  let subagents = 0;
  let peak = 0;
  const commands = []; // every Bash command, with its turn and whether a sub-agent ran it
  const edits = []; // every Edit/Write/NotebookEdit target
  const dispatches = []; // Task/Agent prompts
  let stopReason = 'end_turn';
  turns.forEach((t, ti) => {
    transcript.push({ role: 'user', content: t.user });
    for (const e of t.events) {
      if (e.type === 'system' && e.subtype === 'init' && ti === 0) transcript.unshift({ role: 'system', content: `model: ${e.model} · skills: ${(e.skills ?? []).join(', ')} · agents: ${(e.agents ?? []).join(', ')}` });
      if (e.type === 'assistant') {
        const side = e.parent_tool_use_id ? ' (sub-agent)' : '';
        const u = e.message.usage;
        if (u && !e.parent_tool_use_id) peak = Math.max(peak, (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0));
        for (const c of e.message.content) {
          if (c.type === 'text' && c.text.trim()) transcript.push({ role: 'assistant', content: side ? `${side.trim()} ${c.text}` : c.text });
          if (c.type === 'tool_use') {
            toolCalls++;
            transcript.push({ role: 'tool_call', name: `${c.name}${side}`, content: JSON.stringify(c.input, null, 2) });
            if (c.name === 'Bash') commands.push({ turn: ti, sub: !!e.parent_tool_use_id, command: String(c.input.command ?? '') });
            if (['Edit', 'Write', 'NotebookEdit', 'MultiEdit'].includes(c.name)) edits.push({ turn: ti, sub: !!e.parent_tool_use_id, file: String(c.input.file_path ?? c.input.notebook_path ?? '') });
            if (c.name === 'Task' || c.name === 'Agent') { subagents++; dispatches.push({ turn: ti, prompt: String(c.input.prompt ?? ''), description: String(c.input.description ?? '') }); }
          }
        }
      }
      if (e.type === 'user' && Array.isArray(e.message?.content)) {
        for (const c of e.message.content) if (c.type === 'tool_result') transcript.push({ role: 'tool_result', content: textOf(c.content).slice(0, 4000) });
      }
      if (e.type === 'result') {
        for (const [k] of Object.entries(e.modelUsage ?? {})) models.add(k);
        cost += e.total_cost_usd ?? 0;
        for (const k of Object.keys(usage)) usage[k] += e.usage?.[k] ?? 0;
        if (e.subtype !== 'success') stopReason = e.subtype;
      }
    }
  });
  const last = turns.at(-1);
  return {
    transcript,
    turns: turns.map((t) => ({ user: t.user, end: t.end, reply: t.reply ?? null, seconds: t.seconds, text: lastText(t.events) })),
    model: [...models].sort().join('+'),
    usage, stop_reason: stopReason,
    status: stopReason.startsWith('error_max') ? 'truncated' : 'ok',
    commands, edits, dispatches,
    perf: { tool_calls: toolCalls, subagents, user_turns: turns.length, context_peak_tokens: peak, claude_cost_usd: Math.round(cost * 10000) / 10000, last_end: last?.end },
  };
}
