// Rule conflicts between skills, and between a skill and the project's AGENTS.md.
// Deterministic and explainable: sentences are matched against data-driven topics (catalog/rule-topics.json),
// each conflict quotes both sentences with file and line. Heuristic by design — it catches explicit,
// opposite instructions ("never commit" vs "commits automatically, no confirmation needed"), not every nuance.
import fs from 'node:fs';
import path from 'node:path';
import { CATALOG_DIR, readJson } from '../util.js';

let TOPICS = null;
export function loadTopics() {
  if (!TOPICS) {
    TOPICS = readJson(path.join(CATALOG_DIR, 'rule-topics.json')).topics.map((t) => ({
      ...t,
      subjectRe: t.subject ? new RegExp(t.subject, 'gi') : null,
      verbsRe: t.verbs ? new RegExp(`\\b${t.verbs}\\b[^.;:]{0,30}$`, 'i') : null,
      requiresRe: t.requires ? new RegExp(t.requires, 'i') : null,
      valueRes: t.values ? Object.entries(t.values).map(([v, re]) => [v, new RegExp(re, 'gi')]) : null,
    }));
  }
  return TOPICS;
}

const NEG = /(❌|🚫|⛔|\b(?:never|stop before|refuse to|do not|don't|must not|mustn't|should not|shouldn't|cannot|can't|not allowed to|is not allowed|are not allowed|not permitted|forbidden|prohibited|avoid)\b)(?!\s+ask)/giu;
const NO_ASK = /\b(don't|do not|never|no need to)\s+ask\b/i;
const APPROVAL = /\b(explicit (go|approval|permission|consent|confirmation|ok)|ask (the user )?(for (permission|approval|confirmation) )?before|wait(s)? for (the user's |explicit |user )?(approval|confirmation|go|permission)|only (when|after|if) the user|requires? (the user's |user |explicit )?(approval|confirmation|permission))\b/i;
// "Does it without asking": strong markers, or "automatically" tied to the agent or to the action verb.
// "Automatically" alone mostly describes tools ("builds automatically") and is not an instruction.
const AUTO = /\b(without (asking|any confirmation|confirmation|approval|permission|prompting)|no (confirmation|approval|permission) (is )?(needed|required|necessary)|(you|the agent|agent|copilot|claude|the assistant|assistant|cursor|kiro|gemini)\b[^.|]{0,20}\bautomatically|automatically\s+(commit|push|deploy|publish|install|add|run))\b/gi;
const CLAUSE_BREAK = /[.;:|·•]|\s[—–-]\s|\b(but|while|whereas|then)\b/i;
// What may follow the action for the rule to be about the action in general ("never commit", "commit your changes
// without asking"), not a specific object ("never commit secrets", "commit directly to main").
const GENERAL_TAIL = /^[\s*`'"]*($|[,;:)!?]|\.([\s*_)"']|$)|\b(or|and|nor|without|unless|until|before|after|on your behalf|anything|any changes|changes|the changes|your changes|your work|the work|code changes|automatically|yourself|for the user|commits|to git|to (the )?remote|to origin|upstream|branch(es)?)\b)/i;
const BAD_EXAMPLE = /^[>\s*_-]*(❌|🚫|(bad|wrong|don't|do not|avoid|anti-?pattern)\b\**\s*:)/iu;
const DETERMINER = /\b(the|a|an|each|every|your|our|this|that|its|their|from|any|no)\s+(\w+[\s-]+)?$/i;
const PASSIVE = /\b(is|are|be|been|was|were|gets?|being)\s+(never\s+|not\s+|automatically\s+)?$/i;
const SELF = /\bthis skill\b/i;

/** First match used as an action (verb), not as a noun after a determiner ("the push", "a commit"). */
function verbMatch(re, text) {
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text))) {
    const before = text.slice(Math.max(0, m.index - 30), m.index);
    if (!DETERMINER.test(before) && !PASSIVE.test(before)) return m;
  }
  return null;
}

/** True when the action is about acting in general, also at the end of a verb list ("never commit, push or branch."). */
function isGeneral(tail) {
  if (GENERAL_TAIL.test(tail) && !/^[\s*`'"]*(,|\bor\b|\band\b|\bnor\b)/i.test(tail)) return true;
  const rest = tail.replace(/^(?:[\s*`'"]*(?:,|\bor\b|\band\b|\bnor\b)\s*(?:or\s+|and\s+)?[a-z]+)+/i, '');
  return rest !== tail && GENERAL_TAIL.test(rest) && !/^[\s*`'"]*(,|\bor\b|\band\b)/i.test(rest);
}

/** "automatically <verb>" counts only for the topic of that verb. */
function autoApplies(marker, topic) {
  const v = marker.match(/automatically\s+(\w+)$/i);
  return !v || new RegExp(topic.subject, 'i').test(v[1]);
}

function ownSubject(text) {
  return loadTopics().some((t) => t.kind === 'permission' && verbMatch(t.subjectRe, text));
}

const CHOICE_NEG = /(\bnot|\bnever|\bdon't|\bdo not|\bavoid|\binstead of|\brather than|\bno)\s+(use\s+|using\s+)?$/i;

const SHELL_LANGS = new Set(['bash', 'sh', 'shell', 'zsh', 'console', 'powershell', 'pwsh', 'ps1', 'cmd', 'bat']);
const COMMAND_LINE = /^\s*(\$\s+)?(git|npm|pnpm|yarn|bun|npx|vercel|gh|docker|kubectl|helm|terraform|dotnet|python3?|pip|uv|cargo|go|make)\b/;

/** A code block counts as the action of the sentence before it only if it is shell commands. */
function isShell(lang, code) {
  if (SHELL_LANGS.has(lang)) return true;
  const body = code.filter((l) => l.trim());
  return !lang && body.length > 0 && body.every((l) => COMMAND_LINE.test(l));
}

/** Sentence spans of one line: end at . ! ? followed by space or end of line, never inside `code`. */
function splitSentences(line) {
  const spans = [];
  let from = 0;
  let tick = false;
  for (let k = 0; k < line.length; k++) {
    const c = line[k];
    if (c === '`') tick = !tick;
    else if (!tick && '.!?'.includes(c)) {
      let end = k + 1;
      while (end < line.length && /[*_)"']/.test(line[end])) end++;
      if (end === line.length || /\s/.test(line[end])) {
        spans.push([from, end]);
        from = end;
        k = end - 1;
      }
    }
  }
  if (from < line.length) spans.push([from, line.length]);
  return spans;
}

/** Split markdown into sentences with positions; code blocks are not rules but give context to a sentence ending in ':'. */
export function sentences(text) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  if (lines[0] === '---') { i = lines.indexOf('---', 1) + 1 || lines.length; } // skip frontmatter
  const out = [];
  let inCode = false;
  let code = [];
  let lang = '';
  let pendingColon = null;
  for (; i < lines.length; i++) {
    const line = lines[i];
    const fence = line.match(/^\s*(```|~~~)\s*([\w+-]*)/);
    if (fence) {
      if (inCode) { if (pendingColon && isShell(lang, code)) pendingColon.context = code.join('\n'); pendingColon = null; code = []; }
      else lang = fence[2].toLowerCase();
      inCode = !inCode;
      continue;
    }
    if (inCode) { code.push(line); continue; }
    if (line.trim()) pendingColon = null;
    for (const [from, to] of splitSentences(line)) {
      const raw = line.slice(from, to);
      if (!raw.trim()) continue;
      // The span starts after list markers so removing a sentence keeps the bullet of what remains.
      const lead = raw.match(/^\s*(?:(?:[-*+]|\d+[.)])\s+)?/)[0].length;
      const start = from + lead;
      const s = { line: i + 1, start, end: to, text: raw.trim(), context: '' };
      out.push(s);
      if (/:\s*\**\s*$/.test(raw)) pendingColon = s;
    }
  }
  return out;
}

/** Rules in one document. origin: { kind: 'skill'|'agents-md', name, file } */
export function extractRules(text, origin) {
  const rules = [];
  for (const s of sentences(text)) {
    for (const t of loadTopics()) {
      if (t.kind === 'permission') {
        const m = verbMatch(t.subjectRe, s.text);
        // A code block after "…:" gives the subject only when the sentence itself names no action.
        const inContext = !m && s.context && !ownSubject(s.text) && new RegExp(t.subject, 'i').test(s.context);
        if (!m && !inContext) continue;
        // A gerund opening the sentence is its subject ("Pushing, deploying … needs explicit approval"): general.
        const opening = m && /ing$/i.test(m[0]) && /^[\s>*_\-\d.]*([a-z]+ing,?\s+(and\s+|or\s+)?)*$/i.test(s.text.slice(0, m.index));
        if (m && !opening && !isGeneral(s.text.slice(m.index + m[0].length))) continue;
        const at = m ? m.index : s.text.length;
        let polarity = null;
        // The negation must govern the action: at most a few words between them ("never commit, push or branch").
        const negBefore = [...s.text.matchAll(NEG)].some((n) => n.index < at && at - (n.index + n[0].length) <= 25 && !CLAUSE_BREAK.test(s.text.slice(n.index, at)));
        // Markers count only in the same clause as the action (or anywhere when the action is in the code block).
        const near = (re) => [...s.text.matchAll(new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`))]
          .some((x) => !m || !CLAUSE_BREAK.test(s.text.slice(Math.min(x.index, at), Math.max(x.index + x[0].length, at))));
        if (near(NO_ASK)) polarity = 'auto';
        else if (negBefore) polarity = 'forbid';
        else if (near(APPROVAL)) polarity = 'forbid';
        else if ([...s.text.matchAll(AUTO)].some((x) => autoApplies(x[0], t) && (!m || !CLAUSE_BREAK.test(s.text.slice(Math.min(x.index, at), Math.max(x.index + x[0].length, at)))))) polarity = 'auto';
        // "❌ BAD: deploys without approval" lists what not to do.
        if (polarity === 'auto' && BAD_EXAMPLE.test(s.text)) polarity = 'forbid';
        // "This skill never runs git commit" describes the skill, not a rule for the agent.
        if (polarity === 'forbid' && SELF.test(s.text)) polarity = null;
        if (polarity) rules.push({ topic: t.id, label: t.label, kind: t.kind, polarity, ...pos(s), origin });
      } else {
        if (t.requiresRe && !t.requiresRe.test(s.text)) continue;
        const found = [];
        for (const [value, re] of t.valueRes) {
          re.lastIndex = 0;
          let vm;
          while ((vm = re.exec(s.text))) {
            const before = s.text.slice(Math.max(0, vm.index - 60), vm.index);
            let mode = null;
            if (CHOICE_NEG.test(before)) mode = 'forbid';
            else if (t.verbsRe.test(before)) mode = 'require';
            if (mode) found.push({ topic: t.id, label: t.label, kind: t.kind, value, mode, ...pos(s), origin });
          }
        }
        // Several required values in one sentence ("4 spaces (or tabs)") list options; not a rule.
        const required = new Set(found.filter((r) => r.mode === 'require').map((r) => r.value));
        if (required.size > 1 && !found.some((r) => r.mode === 'forbid')) continue;
        rules.push(...found);
      }
    }
  }
  return dedupeRules(rules);
}

const pos = (s) => ({ text: s.text.length > 240 ? `${s.text.slice(0, 237)}…` : s.text, line: s.line, start: s.start, end: s.end });

function dedupeRules(rules) {
  const seen = new Set();
  return rules.filter((r) => {
    const k = `${r.topic}|${r.polarity ?? `${r.mode}:${r.value}`}|${r.line}|${r.start}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Rules of a skill from its in-memory files (every Markdown file). */
export function skillRulesFromFiles(name, files) {
  return files.filter((f) => /\.md$/i.test(f.rel) && f.content && f.content.length < 1 << 20)
    .flatMap((f) => extractRules(f.content.toString('utf8'), { kind: 'skill', name, file: f.rel }));
}

/** Rules of a skill installed on disk. */
export function skillRulesFromDir(name, dir) {
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile() && /\.md$/i.test(e.name) && fs.statSync(full).size < 1 << 20) files.push({ rel: path.relative(dir, full).split(path.sep).join('/'), content: fs.readFileSync(full) });
    }
  };
  walk(dir);
  return skillRulesFromFiles(name, files).map((r) => ({ ...r, origin: { ...r.origin, dir } }));
}

/** Two rules contradict when an agent cannot follow both. */
/** Project or user instruction files (AGENTS.md, CLAUDE.md, .cursor/rules, steering…), as opposed to skills. */
export const isInstructions = (origin) => origin.kind === 'instructions' || origin.kind === 'agents-md';

export function contradicts(a, b) {
  if (a.topic !== b.topic) return false;
  // Exclusive choices (package manager, test framework…) are the project's decision: two skills documenting
  // different tools do not conflict; a skill against the project's AGENTS.md does.
  if (a.kind === 'choice' && !isInstructions(a.origin) && !isInstructions(b.origin)) return false;
  if (a.kind === 'permission') return a.polarity !== b.polarity;
  if (a.mode === 'require' && b.mode === 'require') return a.value !== b.value;
  return (a.mode === 'require' && b.mode === 'forbid' && a.value === b.value) || (a.mode === 'forbid' && b.mode === 'require' && a.value === b.value);
}

export function describeRule(r) {
  if (r.kind === 'permission') return r.polarity === 'auto' ? `does it without asking` : `forbids it or requires explicit approval`;
  return r.mode === 'require' ? `requires ${r.value}` : `forbids ${r.value}`;
}

const where = (r) => (isInstructions(r.origin) ? `${r.origin.file}:${r.line}` : `skill ${r.origin.name} (${r.origin.file}:${r.line})`);

/**
 * Conflicts of `incoming` rules (one skill being installed) against `others` (other skills, AGENTS.md).
 * → [{ topic, label, skill, incoming, other, impediment }]
 */
export function findRuleConflicts(incoming, others) {
  const out = [];
  const seen = new Set();
  for (const a of incoming) {
    for (const b of others) {
      if (!contradicts(a, b)) continue;
      const key = `${a.topic}|${a.origin.name}|${a.polarity ?? `${a.mode}:${a.value}`}|${b.origin.kind}|${b.origin.name ?? ''}|${b.origin.file}|${b.line}|${b.start}|${b.polarity ?? `${b.mode}:${b.value}`}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        topic: a.topic, label: a.label, skill: a.origin.name, incoming: a, other: b,
        impediment: `${a.label}: ${where(a)} ${describeRule(a)} ("${a.text}"), while ${where(b)} ${describeRule(b)} ("${b.text}"). An agent that loads both receives contradictory instructions.`,
      });
    }
  }
  return out;
}

/**
 * Remove the conflicting sentences from an instruction file (AGENTS.md, CLAUDE.md, a rule…). A line left with only list or emphasis markers is dropped.
 * edits: [{ line, start, end }] → { text, removed: [{ line, text }] }
 */
export function removeSentences(text, edits) {
  const lines = String(text).split('\n');
  const byLine = new Map();
  for (const e of edits) (byLine.get(e.line) ?? byLine.set(e.line, []).get(e.line)).push(e);
  const removed = [];
  const drop = new Set();
  for (const [ln, list] of byLine) {
    let line = lines[ln - 1];
    if (line === undefined) continue;
    const spans = [...new Map(list.map((e) => [`${e.start}:${e.end}`, e])).values()].sort((x, y) => y.start - x.start);
    for (const sp of spans) {
      removed.push({ line: ln, text: line.slice(sp.start, sp.end).trim() });
      line = `${line.slice(0, sp.start)}${line.slice(sp.end)}`;
    }
    line = line.replace(/\s+$/, '').replace(/(\S)\s{2,}(\S)/g, '$1 $2');
    if (/^[\s>*_\-+\d.)]*$/.test(line)) drop.add(ln - 1);
    else lines[ln - 1] = line;
  }
  return { text: lines.filter((_, idx) => !drop.has(idx)).join('\n'), removed: removed.sort((a, b) => a.line - b.line) };
}

/** Kept for callers of the first version. */
export const removeFromAgentsMd = removeSentences;
