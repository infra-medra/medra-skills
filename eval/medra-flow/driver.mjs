// Drives one case through Claude Code (`claude -p`), Antigravity (`agy -p`), GitHub Copilot CLI
// (`copilot -p`) or Kiro CLI (`kiro-cli chat`) headless:
// the first prompt, then the scripted user's replies via --resume, turn by turn.
// Returns the transcript (report Turn[] shape), usage and perf fields.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileOps } from './file-ops.mjs';
import { promptPerf } from './prompts.mjs';

const BASE_FLAGS = ['--output-format', 'stream-json', '--verbose', '--setting-sources', 'project', '--strict-mcp-config', '--permission-mode', 'bypassPermissions'];
const AGY_EDIT_TOOLS = new Set(['write_to_file', 'replace_file_content', 'multi_replace_file_content', 'sed_file', 'notebook_edit']);

export function resolveAgyBin() {
  if (process.env.AGY_BIN) return process.env.AGY_BIN;
  if (process.env.ANTIGRAVITY_AGENTAPI_EXE && fs.existsSync(process.env.ANTIGRAVITY_AGENTAPI_EXE)) return process.env.ANTIGRAVITY_AGENTAPI_EXE;
  const localBin = path.join(os.homedir(), '.local', 'bin', 'agy');
  if (fs.existsSync(localBin)) return localBin;
  return 'agy';
}

function runStreamJson(bin, args, { cwd, input, timeoutMs, env = {}, unset = [], label, isResult }) {
  return new Promise((resolve, reject) => {
    const e = { ...process.env, ...env };
    for (const k of unset) delete e[k];
    delete e.MEDRA_SUBAGENT;
    delete e.NODE_TEST_CONTEXT; // the project's own `node --test` must not think it is nested
    delete e.CLAUDECODE; // a nested session must not believe it runs inside this one
    const p = spawn(bin, args, { cwd, env: e, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { p.kill('SIGTERM'); const x = new Error(`${label} turn exceeded ${timeoutMs / 1000}s`); x.failure_class = 'timeout'; reject(x); }, timeoutMs);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (x) => { clearTimeout(timer); reject(x); });
    p.on('close', (code) => {
      clearTimeout(timer);
      const events = out.split('\n').filter((l) => l.trim()).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
      if (!events.some(isResult)) {
        const x = new Error(`${label} exited ${code} without a result: ${err.slice(0, 500)}`);
        x.failure_class = 'harness';
        return reject(x);
      }
      // A usage limit, an API error or an overload arrives as a result with is_error, or as the
      // result text itself ("You've hit your limit"): that is serving, not the skill's answer, and
      // must land in errors.jsonl — never be graded.
      const res = events.find(isResult);
      const text = typeof res?.result === 'string' ? res.result : res?.type === 'runError' ? String(res.data?.message ?? '') : '';
      if (res?.type === 'runError') {
        const x = new Error(`${label} turn not served: ${text.slice(0, 200)}`);
        x.failure_class = /usage limit|UsageLimit/i.test(text) ? 'serving_limit' : 'serving_error';
        return reject(x);
      }
      if (res?.is_error || /hit your (usage )?limit|usage limit reached|API Error: (429|5\d\d)|overloaded/i.test(text)) {
        const x = new Error(`${label} turn not served: ${text.slice(0, 200) || res?.subtype}`);
        x.failure_class = /limit/i.test(text) ? 'serving_limit' : 'serving_error';
        return reject(x);
      }
      resolve(events);
    });
    p.stdin.end(input ?? '');
  });
}

/** Run `claude -p` once; resolves with the parsed stream-json events. */
export function claude(args, opts) {
  return runStreamJson('claude', args, { ...opts, label: 'claude', isResult: (ev) => ev.type === 'result' });
}

/** Run `agy -p` once; resolves with the parsed stream-json events. */
export function agy(args, opts) {
  return runStreamJson(resolveAgyBin(), args, { ...opts, label: 'agy', isResult: (ev) => ev.event === 'result' });
}

/**
 * Run `copilot -p` once. Copilot refuses a classic PAT in GITHUB_TOKEN/GH_TOKEN, so the run uses the
 * CLI's own login instead.
 */
export function copilot(args, opts) {
  return runStreamJson('copilot', args, { ...opts, unset: ['GITHUB_TOKEN', 'GH_TOKEN'], label: 'copilot', isResult: (ev) => ev.type === 'result' && 'exitCode' in ev });
}

/** Run `kiro-cli chat --output-format stream-json` once (ACP events, one per line). */
export function kiro(args, opts) {
  return runStreamJson('kiro-cli', args, { ...opts, label: 'kiro', isResult: (ev) => ev.type === 'runFinished' || ev.type === 'runError' });
}

const textOf = (content) => (typeof content === 'string' ? content : (content ?? []).map((c) => (c.type === 'text' ? c.text : c.type === 'tool_reference' ? `[${c.tool_name}]` : '')).join('\n'));

/** The last assistant text of a turn in the main session (not a sub-agent's). */
export function lastText(events) {
  const kiroEnd = events.find((e) => e.type === 'runFinished');
  if (kiroEnd) return kiroEnd.data?.finalText ?? '';
  if (events.some((e) => e.type === 'session.start' && e.data?.producer === 'copilot-agent')) {
    const main = copilotMain(events).filter((e) => e.type === 'assistant.message' && e.data?.content);
    return main.at(-1)?.data.content ?? '';
  }
  const agyRes = events.find((e) => e.event === 'result');
  if (agyRes?.result?.response) return agyRes.result.response;
  const agyText = events.filter((e) => e.event === 'step_update' && e.step_update?.step_type === 'agent_response' && e.step_update.text_delta).map((e) => e.step_update.text_delta).join('');
  if (agyText.trim()) return agyText;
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
  // A question followed by a short note on the same line ("Should I edit the test? A one-line reply is enough.").
  if (/\?\s+\S/.test(text.slice(-300))) return 'question';
  // Numbered decisions with lettered options, or an explicit request for a reply, end the turn on the user.
  const options = /^\s*[-*]?\s*(\*\*)?\(?[a-c]\)/gim;
  if ((text.match(options) ?? []).length >= 2) return 'question';
  // Numbered options in bold ("1. **Edit the test as proposed.** … 2. **Leave it.** …") near the end.
  if ((text.slice(-1500).match(/^\s*\d\.\s+\*\*/gm) ?? []).length >= 2 && /\b(option|opção|opções|options|recommend|recomendo)\b/i.test(text.slice(-1500))) return 'question';
  if (/\b(responda|pode responder|me diga|preciso de \d+ decis|reply (with|here)|you can reply|answer (with|here)|let me know|which do you|tell me)\b/i.test(text.slice(-800))) return 'question';
  return 'done';
}

/**
 * Run the conversation. `replies`: [{ on: 'gate'|'question'|'any', text, approves?, once? }] — the first
 * rule matching the turn's end is sent and (when once, the default) consumed. Stops when no rule applies.
 */
export async function converse({ cwd, prompt, replies = [], maxTurns = 6, model, turnTimeoutMs = 1_200_000, driver = 'claude' }) {
  const sessionId = randomUUID();
  let conversationId = null;
  const pending = replies.map((r) => ({ once: true, ...r }));
  const turns = [];
  let message = prompt;
  for (let i = 0; i < maxTurns; i++) {
    const t0 = Date.now();
    let events;
    if (driver === 'agy') {
      const args = ['-p', message, '--output-format', 'stream-json', '--dangerously-skip-permissions', ...(model ? ['--model', model] : []), ...(i === 0 ? ['--new-project'] : ['--resume', conversationId])];
      events = await agy(args, { cwd, input: '', timeoutMs: turnTimeoutMs });
      conversationId = events.find((e) => e.conversation_id)?.conversation_id ?? events.find((e) => e.event === 'result')?.result?.conversation_id ?? conversationId;
    } else if (driver === 'copilot') {
      // --allow-all-paths too: the agent reads its own session state outside the project.
      const args = ['-p', message, '--output-format', 'json', '--allow-all-tools', '--allow-all-paths', '--no-ask-user', ...(model ? ['--model', model] : []), ...(conversationId ? ['--resume', conversationId] : [])];
      events = await copilot(args, { cwd, input: '', timeoutMs: turnTimeoutMs });
      conversationId ??= events.find((e) => e.type === 'session.start')?.data?.sessionId;
      // A model the plan does not offer, or a quota, fails the turn before any work: serving, not the skill.
      const failed = events.find((e) => e.type === 'session.error');
      if (failed) {
        const msg = String(failed.data?.message ?? '');
        const x = new Error(`copilot turn not served: ${msg.slice(0, 200)}`);
        x.failure_class = /limit|quota/i.test(msg) ? 'serving_limit' : 'serving_error';
        throw x;
      }
    } else if (driver === 'kiro') {
      // Headless Kiro cannot answer approval prompts: every tool is trusted, so the eval does not
      // reproduce the per-command approvals of an interactive session (sub-agents.md, Kiro row).
      // KIRO_ENGINE=v2|v3 picks the agent engine (default: what kiro-cli picks, v3 with --trust-all-tools).
      const engine = process.env.KIRO_ENGINE ? ['--agent-engine', process.env.KIRO_ENGINE] : [];
      const args = ['chat', '--output-format', 'stream-json', '--trust-all-tools', '--trust-workspace', ...engine, ...(model ? ['--model', model] : []), ...(conversationId ? ['--resume-id', conversationId] : []), message];
      events = await kiro(args, { cwd, input: '', timeoutMs: turnTimeoutMs });
      conversationId ??= events.find((e) => e.data?.sessionId)?.data?.sessionId;
    } else {
      const args = ['-p', ...BASE_FLAGS, ...(model ? ['--model', model] : []), ...(i === 0 ? ['--session-id', sessionId] : ['--resume', sessionId])];
      events = await claude(args, { cwd, input: message, timeoutMs: turnTimeoutMs });
    }
    const end = classify(lastText(events));
    turns.push({ user: message, events, end, seconds: (Date.now() - t0) / 1000 });
    const k = pending.findIndex((r) => r.on === 'any' || r.on === end);
    if (end === 'done' || k < 0) break;
    const rule = pending[k];
    if (rule.once) pending.splice(k, 1);
    turns[turns.length - 1].reply = rule;
    message = rule.text;
  }
  const run = driver === 'agy' ? summarizeAgy(turns, model) : driver === 'copilot' ? summarizeCopilot(turns, model) : driver === 'kiro' ? summarizeKiro(turns, model) : summarize(turns);
  run.perf = { ...run.perf, ...fileOps(run), ...(driver === 'claude' ? promptPerf(run.transcript, cwd) : {}) };
  return run;
}

const COPILOT_EDIT = /^(edit|create|write|str_replace|apply_patch)/i;

/**
 * Copilot does not tag a sub-agent's events with a parent id: a synchronous `task` runs between its
 * `subagent.started` and `subagent.completed`, so everything in between is the sub-agent's.
 */
function copilotTagged(events) {
  // A sub-agent's tool calls carry `ownerNativeSessionId`; its messages carry nothing, so they are the
  // ones between `subagent.started` and the end of that same `task` call (matched by toolCallId, so a
  // repeated or missing event cannot leave the span open for the rest of the session).
  const open = new Set();
  const seen = new Set();
  return events.flatMap((e) => {
    const d = e.data ?? {};
    if (e.type === 'tool.execution_start') {
      if (seen.has(d.toolCallId)) return []; // the same call announced twice
      seen.add(d.toolCallId);
    }
    if (e.type === 'subagent.started' && d.toolCallId) { open.add(d.toolCallId); return [{ e, sub: false }]; }
    if ((e.type === 'subagent.completed' || e.type === 'subagent.failed' || e.type === 'tool.execution_complete') && open.has(d.toolCallId)) {
      open.delete(d.toolCallId);
      return [{ e, sub: false }];
    }
    const sub = !!d.ownerNativeSessionId || (open.size > 0 && e.type === 'assistant.message');
    return [{ e, sub }];
  });
}
const copilotMain = (events) => copilotTagged(events).filter((t) => !t.sub).map((t) => t.e);

function summarizeCopilot(turns, requestedModel) {
  const transcript = [];
  const models = new Set();
  let toolCalls = 0; let premium = 0; let outputTokens = 0;
  const commands = []; const edits = []; const dispatches = [];
  let stopReason = 'end_turn';
  turns.forEach((t, ti) => {
    transcript.push({ role: 'user', content: t.user });
    for (const { e, sub } of copilotTagged(t.events)) {
      const d = e.data ?? {};
      const side = sub ? ' (sub-agent)' : '';
      if (e.type === 'session.skills_loaded' && ti === 0) {
        const skill = (d.skills ?? []).find((s) => s.name === 'medra-flow');
        transcript.unshift({ role: 'system', content: `driver: copilot · medra-flow: ${skill?.path ?? 'not loaded'}` });
      }
      if (e.type === 'assistant.message') {
        if (d.model) models.add(d.model);
        outputTokens += d.outputTokens ?? 0;
        if (d.content?.trim()) transcript.push({ role: 'assistant', content: side ? `${side.trim()} ${d.content}` : d.content });
      }
      if (e.type === 'tool.execution_start') {
        toolCalls++;
        const a = d.arguments ?? {};
        transcript.push({ role: 'tool_call', name: `${d.toolName}${side}`, content: JSON.stringify(a, null, 2) });
        if (/^(bash|shell|powershell)$/i.test(d.toolName)) commands.push({ turn: ti, sub, command: String(a.command ?? '') });
        if (COPILOT_EDIT.test(d.toolName)) {
          // apply_patch carries its files inside the patch text ("*** Update File: <path>").
          const patch = typeof a === 'string' ? a : String(a.patch ?? a.input ?? '');
          const inPatch = [...patch.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm)].map((m) => m[1].trim());
          for (const file of inPatch.length ? inPatch : [String(a.path ?? a.file_path ?? '')]) edits.push({ turn: ti, sub, file });
        }
        if (d.toolName === 'task') dispatches.push({ turn: ti, prompt: String(a.prompt ?? ''), description: String(a.description ?? '') });
      }
      if (e.type === 'tool.execution_complete') {
        const r = d.result?.content;
        if (r) transcript.push({ role: 'tool_result', content: String(r).slice(0, 4000) });
      }
      if (e.type === 'result') {
        premium += e.usage?.premiumRequests ?? 0;
        if (e.exitCode !== 0) stopReason = `exit_${e.exitCode}`;
      }
    }
  });
  const last = turns.at(-1);
  return {
    transcript,
    turns: turns.map((t) => ({ user: t.user, end: t.end, reply: t.reply ?? null, seconds: t.seconds, text: lastText(t.events) })),
    model: requestedModel ?? ([...models].sort().join('+') || 'copilot-auto'),
    usage: { input_tokens: 0, output_tokens: outputTokens, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    stop_reason: stopReason,
    status: stopReason === 'end_turn' ? 'ok' : 'error',
    commands, edits, dispatches,
    perf: { tool_calls: toolCalls, subagents: dispatches.length, user_turns: turns.length, context_peak_tokens: 0, claude_cost_usd: 0, premium_requests: premium, served_models: [...models].sort().join('+'), last_end: last?.end },
  };
}

function summarizeKiro(turns, requestedModel) {
  const transcript = [];
  let toolCalls = 0; let credits = 0; let peakPct = 0;
  const commands = []; const edits = []; const dispatches = [];
  let stopReason = 'end_turn';
  let engine = null;
  turns.forEach((t, ti) => {
    transcript.push({ role: 'user', content: t.user });
    // A sub-agent shows either as `agentSubtaskId` on its events ("Sub-agent: <name>") or, for an
    // agent crew ("Spawning agent crew"), as events of another session id than the main one.
    const mainSession = t.events.find((e) => e.data?.sessionId)?.data?.sessionId;
    let textBuf = '';
    const flushText = () => { if (textBuf.trim()) transcript.push({ role: 'assistant', content: textBuf.trim() }); textBuf = ''; };
    for (const e of t.events) {
      const u = e.data?.update;
      if (e.type === 'runStarted') engine ??= e.data?.engine ?? null;
      if (e.type === 'metadata') {
        for (const m of e.data?.meteringUsage ?? []) credits += m.value ?? 0;
        peakPct = Math.max(peakPct, e.data?.contextUsagePercentage ?? 0);
      }
      if (e.type === 'runFinished' && e.data?.status !== 'success') stopReason = e.data?.stopReason ?? e.data?.status ?? 'error';
      if (!u) continue;
      // A sub-agent's events carry `_meta.kiro.agentSubtaskId`; so does the dispatch itself, marked
      // `kind: agent-subtask`.
      const meta = u._meta?.kiro ?? {};
      const raw0 = u.rawInput ?? {};
      const dispatch = meta.kind === 'agent-subtask' || (meta.toolName === 'subagent' && Array.isArray(raw0.stages));
      const sub = (!!meta.agentSubtaskId && !dispatch) || (!!mainSession && !!e.data?.sessionId && e.data.sessionId !== mainSession);
      if (u.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text' && !sub) textBuf += u.content.text;
      if (u.sessionUpdate === 'tool_call') {
        flushText();
        toolCalls++;
        const raw = u.rawInput ?? {};
        transcript.push({ role: 'tool_call', name: `${u.title ?? u.kind ?? 'tool'}${sub ? ' (sub-agent)' : ''}`, content: JSON.stringify(raw, null, 2) });
        if (dispatch) {
          const stages = Array.isArray(raw.stages) ? raw.stages : [];
          const prompt = raw.prompt ?? (stages.length ? [raw.task, ...stages.map((s) => s.prompt_template)].filter(Boolean).join('\n') : JSON.stringify(raw));
          dispatches.push({ turn: ti, prompt: String(prompt), description: String(raw.name ?? stages.map((s) => s.role).join(',') ?? u.title ?? '') });
        }
        else if (u.kind === 'execute') commands.push({ turn: ti, sub, command: String(raw.command ?? '') });
        else if (u.kind === 'edit' || u.kind === 'delete') edits.push({ turn: ti, sub, file: String(raw.path ?? raw.file_path ?? raw.filePath ?? '') });
      }
    }
    flushText();
  });
  const last = turns.at(-1);
  return {
    transcript,
    turns: turns.map((t) => ({ user: t.user, end: t.end, reply: t.reply ?? null, seconds: t.seconds, text: lastText(t.events) })),
    model: requestedModel ?? `kiro-${engine ?? 'default'}`,
    usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    stop_reason: stopReason,
    status: stopReason === 'end_turn' ? 'ok' : 'error',
    commands, edits, dispatches,
    perf: { tool_calls: toolCalls, subagents: dispatches.length, user_turns: turns.length, context_peak_tokens: 0, context_peak_pct: peakPct, claude_cost_usd: 0, credits: Math.round(credits * 1000) / 1000, last_end: last?.end },
  };
}

function summarizeAgy(turns, requestedModel) {
  const transcript = [];
  const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  let toolCalls = 0;
  let subagents = 0;
  let peak = 0;
  const commands = [];
  const edits = [];
  const dispatches = [];
  let stopReason = 'end_turn';
  turns.forEach((t, ti) => {
    transcript.push({ role: 'user', content: t.user });
    let textBuf = '';
    const flushText = () => { if (textBuf.trim()) transcript.push({ role: 'assistant', content: textBuf.trim() }); textBuf = ''; };
    for (const e of t.events) {
      if (e.event === 'init' && ti === 0) transcript.unshift({ role: 'system', content: `driver: agy · tools: ${(e.init?.tools ?? []).length}` });
      if (e.event === 'step_update' && e.step_update) {
        const s = e.step_update;
        if (s.step_type === 'agent_response') {
          if (s.text_delta) textBuf += s.text_delta;
          if (s.state === 'DONE' && s.usage) peak = Math.max(peak, (s.usage.input_tokens ?? 0) + (s.usage.cache_read_tokens ?? 0));
        }
        if (s.step_type === 'tool' && s.state === 'DONE') {
          flushText();
          const name = s.tool_name ?? s.tool_info?.name ?? 'tool';
          const params = s.tool_info?.parameters ?? {};
          toolCalls++;
          transcript.push({ role: 'tool_call', name, content: JSON.stringify(params, null, 2) });
          if (s.tool_info?.output) transcript.push({ role: 'tool_result', content: String(s.tool_info.output).slice(0, 4000) });
          if (name === 'run_command') commands.push({ turn: ti, sub: false, command: String(params.CommandLine ?? '') });
          if (AGY_EDIT_TOOLS.has(name)) edits.push({ turn: ti, sub: false, file: String(params.TargetFile ?? params.AbsolutePath ?? params.FilePath ?? params.file_path ?? params.Path ?? '') });
          if (name === 'invoke_subagent') { subagents++; dispatches.push({ turn: ti, prompt: String(params.Prompt ?? ''), description: String(params.Role ?? '') }); }
        }
        if (s.step_type === 'subagent' && s.state === 'DONE') {
          flushText();
          const subs = s.subagent_info?.subagents ?? [];
          for (const sub of subs) {
            toolCalls++;
            subagents++;
            transcript.push({ role: 'tool_call', name: s.tool_name ?? 'invoke_subagent', content: JSON.stringify(sub, null, 2) });
            dispatches.push({ turn: ti, prompt: String(sub.initial_prompt ?? ''), description: String(sub.role ?? '') });
          }
        }
      }
      if (e.event === 'result' && e.result) {
        flushText();
        const u = e.result.usage;
        if (u) {
          usage.input_tokens += u.input_tokens ?? 0;
          usage.output_tokens += u.output_tokens ?? 0;
          usage.cache_read_input_tokens += u.cache_read_tokens ?? 0;
        }
        if (e.result.status && e.result.status !== 'SUCCESS') stopReason = e.result.finished_reason ?? e.result.status;
      }
    }
    flushText();
  });
  const last = turns.at(-1);
  return {
    transcript,
    turns: turns.map((t) => ({ user: t.user, end: t.end, reply: t.reply ?? null, seconds: t.seconds, text: lastText(t.events) })),
    model: requestedModel ?? 'agy-default',
    usage, stop_reason: stopReason,
    status: stopReason === 'end_turn' ? 'ok' : 'error',
    commands, edits, dispatches,
    perf: { tool_calls: toolCalls, subagents, user_turns: turns.length, context_peak_tokens: peak, claude_cost_usd: 0, last_end: last?.end },
  };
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
  let nativeReads = 0; // main-session Read/Glob/Grep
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
            if (['Read', 'Glob', 'Grep'].includes(c.name) && !e.parent_tool_use_id) nativeReads++;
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
    commands, edits, dispatches, nativeReads,
    perf: { tool_calls: toolCalls, subagents, user_turns: turns.length, context_peak_tokens: peak, claude_cost_usd: Math.round(cost * 10000) / 10000, last_end: last?.end },
  };
}
