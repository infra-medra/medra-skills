// Other agent tools for run-eval.mjs: how to start each one headless, what it needs from the user's login, and how to read its event stream.
// Each run gets an empty HOME holding only the login files, so a lean-sdd installed globally cannot reach the baseline.
import fs from 'node:fs';
import path from 'node:path';

export const TOOLS = {
  codex: {
    bin: 'codex',
    login: ['.codex/auth.json', '.codex/config.toml'],
    skillDir: '.agents/skills/lean-sdd',
    env: (home) => ({ CODEX_HOME: path.join(home, '.codex') }),
    args: (prompt, model) => ['exec', '--json', '-s', 'workspace-write', '-c', 'approval_policy="never"', ...(model ? ['--model', model] : []), prompt],
  },
  copilot: {
    bin: 'copilot',
    login: ['.copilot/config.json', '.copilot/settings.json'],
    skillDir: '.github/skills/lean-sdd',
    env: () => ({}),
    args: (prompt, model) => ['-p', prompt, '--allow-all-tools', '--allow-all-paths', '--output-format', 'json', ...(model ? ['--model', model] : [])],
  },
  agy: {
    bin: 'agy',
    login: ['.gemini/jetski-standalone-oauth-token', '.gemini/antigravity-cli/antigravity-oauth-token', '.gemini/antigravity-cli/settings.json', '.gemini/antigravity-cli/installation_id'],
    skillDir: '.agents/skills/lean-sdd',
    env: () => ({}),
    args: (prompt, model) => ['-p', prompt, '--output-format', 'stream-json', '--dangerously-skip-permissions', ...(model ? ['--model', model] : [])],
  },
};

// A fresh HOME with only the files the tool needs to stay logged in. The caller deletes it when the run ends.
export function makeHome(tool, home, realHome) {
  fs.rmSync(home, { recursive: true, force: true });
  for (const rel of TOOLS[tool].login) {
    const from = path.join(realHome, rel);
    if (!fs.existsSync(from)) continue;
    fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true, mode: 0o700 });
    fs.copyFileSync(from, path.join(home, rel));
    fs.chmodSync(path.join(home, rel), 0o600);
  }
}

const events = (text) => text.split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
const sum = (xs) => xs.reduce((n, x) => n + (x ?? 0), 0);

// -> { ok, input_tokens, output_tokens, turns, steps, cost_usd, models }. `ok` means the tool finished by itself.
export function parseRun(tool, text) {
  const evs = events(text);
  if (tool === 'codex') {
    const done = evs.filter((e) => e.type === 'turn.completed');
    const steps = evs.filter((e) => e.type === 'item.completed' && !['agent_message', 'reasoning'].includes(e.item?.type)).length;
    return { ok: done.length > 0, input_tokens: sum(done.map((e) => e.usage?.input_tokens)), output_tokens: sum(done.map((e) => e.usage?.output_tokens)), turns: done.length, steps, cost_usd: null, models: [] };
  }
  if (tool === 'copilot') {
    const result = evs.findLast((e) => e.type === 'result');
    const models = [...new Set(evs.filter((e) => e.type === 'session.model_change').map((e) => e.data?.newModel))];
    return {
      ok: result?.exitCode === 0,
      input_tokens: 0,
      output_tokens: sum(evs.filter((e) => e.type === 'assistant.message').map((e) => e.data?.outputTokens)),
      turns: evs.filter((e) => e.type === 'model.call_start').length,
      steps: evs.filter((e) => e.type === 'tool.execution_start').length,
      premium_requests: result?.usage?.premiumRequests ?? null,
      cost_usd: null,
      models,
    };
  }
  if (tool === 'agy') {
    const result = evs.findLast((e) => e.event === 'result')?.result;
    const steps = new Set(evs.filter((e) => e.event === 'step_update' && e.step_update?.state === 'DONE' && !['user_input', 'agent_response'].includes(e.step_update.step_type)).map((e) => e.step_update.step_index));
    return { ok: result?.status === 'SUCCESS', input_tokens: result?.usage?.input_tokens ?? 0, output_tokens: result?.usage?.output_tokens ?? 0, turns: result?.num_turns ?? 0, steps: steps.size, cost_usd: null, models: [] };
  }
  throw new Error(`unknown tool '${tool}'`);
}
