// Command implementations. Each returns the success payload; failures throw MedraError.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import YAML from './yaml.js';
import { classifyTestChange, summarizeChange, packSnapshot, unpackSnapshot } from './testdiff.js';
import {
  MedraError, EXIT, refused, envError, usageError, finding, errorsOf, readIf, readText, writeAtomic, rel, resolveSafePath, git, childEnv, sha256,
  identity, today, nowIso, loadConfig, configWarnings, DEFAULT_CONFIG, CHANGE_NAME, ROMAN, listOpt, docsPath, docsRel, CONFIG_FILE,
} from './core.js';
import { parseConstitution, ratifyConstitution, parseTasks, tickTask, parseReport, parseArchiveIndex, ARCHIVE_INDEX_HEADER } from './documents.js';
import { loadLivingSpecs, loadDeltas, nextId, planMerge } from './specs.js';
import { loadLearnings, saveLearnings, nextLearningId, learningsPath, renderLearnings, selectLearnings, STAGES as LEARN_STAGES } from './learnings.js';
import { toLines, headings, trimBlank } from './markdown.js';
import { affectedPlan, fullCommands, dotnetTestProjects } from './affected.js';
import { buildMap, writeMap, loadMap, mapPath } from './testmap.js';
import { changeDir, statePath, loadState, saveState, activeChanges, gateStatus, isApproved, stageHash, GATES, loadTasks, nextTask, specDrift, coverage, changeScenarios, latestReport, securityRelevance, fingerprint, mergeFindings } from './change.js';
import { changeFindings, projectFindings, verifyFindings, reportFreshness, STAGES } from './validate.js';
import { archiveIndexPath, nextTaskPayload } from './context.js';
// Ported from @medra.dev/flow 2.2.0 cli/src/commands.js. Left out, with the modules they need:
// install/update (plugin installer), fix, task context, verify-carry (handoff snapshots).

const constitutionPath = (root) => docsPath(root, 'constitution.md');
const constitutionOf = (root) => parseConstitution(readIf(constitutionPath(root)) ?? '');
const archiveSequence = (root) => parseArchiveIndex(readIf(archiveIndexPath(root))).length;

// ---------- init ----------

export function init(cwd, opts) {
  const root = path.resolve(cwd);
  const configFile = docsPath(root, CONFIG_FILE);
  const created = [];
  const existing = [];
  let config = DEFAULT_CONFIG;
  const plan = [];
  if (fs.existsSync(configFile)) existing.push(configFile);
  else {
    config = {
      ...DEFAULT_CONFIG,
      language: opts.language ?? DEFAULT_CONFIG.language,
      integrations: opts.integrations ? listOpt(opts.integrations) : DEFAULT_CONFIG.integrations,
      testing: { ...DEFAULT_CONFIG.testing, mode: opts.testingMode ?? 'tdd', command: opts.testingCommand ?? null },
    };
    if (!['tdd', 'test-after', 'none'].includes(config.testing.mode)) throw usageError(`Unknown testing mode "${config.testing.mode}"`);
    plan.push([configFile, YAML.stringify(config)]);
  }
  const files = [
    [constitutionPath(root), '**Status:** draft\n'],
    [learningsPath(root), renderLearnings([])],
    [archiveIndexPath(root), ARCHIVE_INDEX_HEADER],
  ];
  for (const [f, content] of files) (fs.existsSync(f) ? existing : plan).push(fs.existsSync(f) ? f : [f, content]);
  writeAtomic(plan);
  created.push(...plan.map(([f]) => f));
  for (const d of [docsPath(root, 'specs')]) if (!fs.existsSync(d)) { fs.mkdirSync(d, { recursive: true }); created.push(d); }
  if (fs.existsSync(configFile)) config = loadConfig(root);
  const result = { created: created.map((f) => rel(root, f)), existing: existing.map((f) => rel(root, f)), config };
  return result;
}

// ---------- new / status / track ----------

export function newChange(root, change, { track = 'fast' }) {
  const findings = [];
  if (!CHANGE_NAME.test(change)) findings.push(finding('new.name', `"${change}" is not a kebab-case change name of 2-8 words`, { remediation: 'Use 2-8 kebab-case words, e.g. "add-user-auth"' }));
  if (!['fast', 'full'].includes(track)) throw usageError('--track must be fast or full');
  if (fs.existsSync(changeDir(root, change))) findings.push(finding('new.exists', `Change "${change}" already exists`, { remediation: 'Choose an unused change name or resume the existing change' }));
  if (constitutionOf(root).status !== 'ratified') findings.push(finding('new.constitution', 'The constitution is not ratified; run /medra:init', { remediation: 'Run "medra constitution ratify --note Initial" to ratify the constitution' }));
  if (findings.length) throw refused(findings);
  const warnings = parseArchiveIndex(readIf(archiveIndexPath(root))).filter((r) => r.change === change)
    .map((r) => finding('new.archived-name', `An archived change #${r.sequence} has the same name`, { severity: 'warning' }));
  const dir = changeDir(root, change);
  fs.mkdirSync(path.join(dir, 'specs'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'reviews'), { recursive: true });
  const state = {
    change, created: today(), track, phase: 'proposed', diff_base: git(root, ['rev-parse', '--short', 'HEAD']) ?? 'none',
    gates: Object.fromEntries(GATES.map((g) => [g, { status: 'pending' }])), gate_notes: [], reviews: [], track_history: [], blockers: [],
    verify_fix_rounds: 0, last_fix_round_at: null,
  };
  saveState(root, change, state);
  return { change, path: rel(root, dir), track, findings: warnings };
}

export function status(root, change) {
  const cfg = loadConfig(root);
  if (!change) {
    const c = constitutionOf(root);
    const store = loadLearnings(root);
    const active = store.entries.filter((e) => e.section === 'Active').length;
    const drift = specDrift(root);
    return {
      project: {
        language: cfg.language,
        constitution: { status: c.status ?? 'missing', version: c.version ?? null },
        capabilities: Object.keys(loadLivingSpecs(root)).length,
        learnings: { active, over_budget: active > cfg.learning.max_active },
      },
      changes: activeChanges(root).map((name) => { const s = loadState(root, name); return { name, track: s.track, phase: s.phase }; }),
      ...(drift.length ? { drift } : {}),
    };
  }
  const state = loadState(root, change);
  const tasks = loadTasks(root, change)?.tasks ?? [];
  const next = nextTask(tasks, state);
  const last = state.reviews[state.reviews.length - 1];
  const sec = latestReport(root, change, 'security');
  return {
    change, track: state.track, phase: state.phase, language: cfg.language, security: securityRelevance(root, change),
    gates: Object.fromEntries(GATES.map((g) => [g, { status: gateStatus(root, change, state, g), by: state.gates[g]?.by ?? null, at: state.gates[g]?.at ?? null }])),
    tasks: { total: tasks.length, done: tasks.filter((t) => t.done).length, next: next ? next.id : null },
    blockers_open: state.blockers.filter((b) => !b.resolved).length,
    reviews: state.reviews.length,
    last_review: last ? { stage: last.stage, verdict: last.verdict } : null,
    last_security: sec ? { path: rel(root, sec.file), round: sec.round, verdict: sec.verdict } : null,
  };
}

export function driftCmd(root) {
  return { drifted: specDrift(root) };
}

function normalizeState(state) {
  state.gates ??= {};
  for (const g of GATES) state.gates[g] ??= { status: 'pending' };
  state.gate_notes ??= [];
  state.reviews ??= [];
  state.track_history ??= [];
  state.blockers ??= [];
  state.verify_fix_rounds ??= 0;
  state.last_fix_round_at ??= null;
  return state;
}

function readYamlState(file) {
  if (!fs.existsSync(file)) return null;
  const parsed = YAML.parse(readText(file));
  return parsed && typeof parsed === 'object' ? normalizeState(parsed) : null;
}

function loadStateAny(root, changeOrPath) {
  if (!changeOrPath.includes('/') && !changeOrPath.includes('\\') && changeOrPath !== '.' && changeOrPath !== '..') {
    const active = statePath(root, changeOrPath);
    if (fs.existsSync(active)) return loadState(root, changeOrPath);
    const archived = readYamlState(docsPath(root, 'changes', 'archive', changeOrPath, '.medra.yaml'));
    if (archived) return archived;
    const archDir = docsPath(root, 'changes', 'archive');
    if (fs.existsSync(archDir)) {
      const match = fs.readdirSync(archDir).filter((d) => d.endsWith(`-${changeOrPath}`)).sort().pop();
      const matched = match ? readYamlState(path.join(archDir, match, '.medra.yaml')) : null;
      if (matched) return matched;
    }
  } else {
    const abs = resolveSafePath(root, changeOrPath);
    const yamlFile = fs.existsSync(abs) && fs.statSync(abs).isDirectory() ? path.join(abs, '.medra.yaml') : abs;
    const loaded = path.basename(yamlFile) === '.medra.yaml' ? readYamlState(yamlFile) : null;
    if (loaded) return loaded;
  }
  throw envError(`No active or archived change "${changeOrPath}"`);
}

function parseTaskIds(spec) {
  const out = new Set();
  for (const part of listOpt(spec)) {
    const m = part.match(/^T(\d+)\s*[–-]\s*T?(\d+)$/i);
    if (m) {
      const a = Number(m[1]);
      const b = Number(m[2]);
      const width = Math.max(m[1].length, 3);
      if (a <= b && b - a <= 200) {
        for (let n = a; n <= b; n++) out.add(`T${String(n).padStart(width, '0')}`);
        continue;
      }
    }
    out.add(part.toUpperCase());
  }
  return out;
}

export function indexCmd(root, { learnings, paths, stage } = {}) {
  if (learnings !== undefined || paths !== undefined || stage !== undefined) {
    if (stage !== undefined && !LEARN_STAGES.includes(stage)) {
      throw usageError(`Unknown stage "${stage}"; expected one of ${LEARN_STAGES.join(', ')}`);
    }
    const caps = listOpt(learnings).filter((c) => c !== 'all');
    const pathList = listOpt(paths);
    const config = loadConfig(root);
    const entries = loadLearnings(root).entries;
    return {
      learnings: selectLearnings(entries, { capabilities: caps, paths: pathList, stage: stage ?? null }, config.learning.context_max),
      context_max: config.learning.context_max,
    };
  }
  const specs = loadLivingSpecs(root);
  const capabilities = Object.entries(specs).sort(([a], [b]) => a.localeCompare(b)).map(([capability, s]) => ({
    capability,
    title: s.title,
    prefix: s.prefix,
    paths: s.paths ?? [],
    purpose: (s.purpose ?? '').split(/\n\s*\n/)[0]?.trim() ?? '',
    requirements: s.requirements.filter((r) => r.id).map((r) => ({ id: r.id, title: r.title })),
    retired: s.retired ?? [],
    next_id: s.prefix ? nextId(s) : null,
  }));
  const active_changes = activeChanges(root).map((name) => {
    const st = loadState(root, name);
    return { change: name, track: st.track, phase: st.phase };
  });
  return { capabilities, active_changes };
}

export function sliceCmd(root, kind, args, opts = {}) {
  switch (kind) {
    case 'state': {
      const state = loadStateAny(root, args[0]);
      return {
        change: state.change,
        track: state.track,
        phase: state.phase,
        diff_base: state.diff_base ?? 'none',
        verify_fix_rounds: Number(state.verify_fix_rounds || 0),
        last_fix_round_at: state.last_fix_round_at ?? null,
        gate_notes: state.gate_notes ?? [],
        reviews: state.reviews ?? [],
        blockers: state.blockers ?? [],
        track_history: state.track_history ?? [],
      };
    }
    case 'req': {
      const reqId = args[0].replace(/^REQ\s+/, '').trim();
      if (opts.change) {
        const safeChangeDir = resolveSafePath(root, docsRel('changes', opts.change));
        const deltas = loadDeltas(safeChangeDir);
        for (const [cap, d] of Object.entries(deltas)) {
          for (const op of ['ADDED', 'MODIFIED', 'REMOVED']) {
            const block = (d.ops[op] ?? []).find((b) => b.id === reqId);
            if (block) return { id: reqId, capability: cap, source: 'delta', operation: op, file: rel(root, d.file), content: block.raw.join('\n') };
          }
        }
      }
      const specs = loadLivingSpecs(root);
      for (const [cap, s] of Object.entries(specs)) {
        const block = (s.requirements ?? []).find((r) => r.id === reqId);
        if (block) return { id: reqId, capability: cap, source: 'living', file: rel(root, s.file), content: block.raw.join('\n') };
      }
      throw refused([finding('slice.not-found', `Requirement "${reqId}" not found`, { ref: reqId })]);
    }
    case 'section': {
      const abs = resolveSafePath(root, args[0]);
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw envError(`File not found: ${args[0]}`);
      const lines = toLines(readText(abs));
      const hs = headings(lines);
      const hm = args[1].match(/^(#{2,3})\s+(.+)$/);
      const wantedLevel = hm ? hm[1].length : null;
      const wantedText = (hm ? hm[2] : args[1]).trim();
      const h = hs.find((x) => (wantedLevel ? x.level === wantedLevel : (x.level === 2 || x.level === 3)) && x.text === wantedText);
      if (!h) throw refused([finding('slice.not-found', `Section "${args[1]}" not found in ${rel(root, abs)}`, { file: rel(root, abs) })]);
      const next = opts.toEnd ? null : hs.find((x) => x.index > h.index && x.level <= h.level);
      const end = next ? next.index : lines.length;
      return { file: rel(root, abs), heading: h.text, content: trimBlank(lines.slice(h.index, end)).join('\n') };
    }
    case 'config': {
      const key = args[0];
      if (!Object.hasOwn(DEFAULT_CONFIG, key)) throw usageError(`Unknown config key "${key}"`);
      const config = loadConfig(root);
      return { key, value: config[key] };
    }
    case 'tasks': {
      const change = args[0];
      loadState(root, change);
      const parsed = loadTasks(root, change);
      if (!parsed) throw envError('tasks.md is missing');
      const wanted = opts.ids ? parseTaskIds(opts.ids) : null;
      const matched = parsed.tasks.filter((t) => (!wanted || wanted.has(t.id)) && (!opts.open || !t.done));
      const lines = matched.map((t) => parsed.lines[t.index]);
      return {
        change,
        tasks: matched.map((t) => ({ id: t.id, done: t.done, phase: t.phase, line: parsed.lines[t.index] })),
        content: lines.join('\n'),
      };
    }
    case 'intake':
      return intake(root, args[0], opts);
    default:
      throw usageError(`Unknown slice kind "${kind}"`);
  }
}

const FILE_REF = /`([^`\s]*[/.][^`\s]*)`/g;

/**
 * An implementer's whole intake in one call: the task lines, the requirement block of every ID they
 * cite, the test strategy (fast track: the proposal's Why), `## Settled` from handoff.md, the
 * learnings for apply on the capabilities and files involved, and the testing config.
 */
function intake(root, change, { ids }) {
  const state = loadState(root, change);
  const parsed = loadTasks(root, change);
  if (!parsed) throw envError('tasks.md is missing');
  const wanted = ids ? parseTaskIds(ids) : null;
  const tasks = parsed.tasks.filter((t) => (wanted ? wanted.has(t.id) : !t.done));
  const reqIds = [...new Set(tasks.flatMap((t) => t.reqs.map((r) => r.replace(/\.S\d+$/, ''))))];
  const requirements = [];
  const missing = [];
  for (const id of reqIds) {
    try { requirements.push(sliceCmd(root, 'req', [id], { change })); } catch (e) {
      if (!(e instanceof MedraError) || e.code !== EXIT.REFUSED) throw e;
      missing.push(id);
    }
  }
  const dir = docsRel('changes', change);
  const section = (file, heading) => {
    try { return sliceCmd(root, 'section', [`${dir}/${file}`, heading]).content; } catch (e) {
      if (e instanceof MedraError && (e.code === EXIT.REFUSED || e.code === EXIT.ENV)) return null;
      throw e;
    }
  };
  const files = [...new Set(tasks.flatMap((t) => [...`${t.description} ${t.verify}`.matchAll(FILE_REF)].map((m) => m[1])))]
    .filter((f) => !/^(https?:|-)/.test(f) && !/^\d/.test(f));
  const config = loadConfig(root);
  const capabilities = [...new Set(requirements.map((r) => r.capability))];
  return {
    change,
    track: state.track,
    testing: config.testing,
    tasks: tasks.map((t) => ({ id: t.id, done: t.done, phase: t.phase, line: parsed.lines[t.index] })),
    requirements: requirements.map(({ id, capability, source, operation, content }) => ({ id, capability, source, ...(operation ? { operation } : {}), content })),
    ...(missing.length ? { missing_requirements: missing } : {}),
    test_strategy: state.track === 'full' ? section('plan.md', 'Test Strategy') : section('proposal.md', 'Why'),
    settled: section('handoff.md', 'Settled'),
    files,
    learnings: selectLearnings(loadLearnings(root).entries, { capabilities, paths: files, stage: 'apply' }, config.learning.context_max),
    blockers_open: state.blockers.filter((b) => !b.resolved).map((b) => ({ task: b.task, note: b.note })),
  };
}

export function track(root, change, to, { reason }) {
  if (!['fast', 'full'].includes(to)) throw usageError('Track must be fast or full');
  if (!reason) throw usageError('--reason is required');
  const state = loadState(root, change);
  if (state.track === to) return { track: to, phase: state.phase };
  if (to === 'fast' && isApproved(root, change, state, 'plan')) throw refused([finding('track.plan-approved', 'Cannot switch to fast after the plan gate is approved')]);
  state.track_history.push({ from: state.track, to, at: nowIso(), reason });
  state.track = to;
  if (to === 'full') {
    state.gates.plan = { status: 'pending' };
    state.gates.tasks = { status: 'pending' };
    if (['proposed', 'tasked', 'implementing'].includes(state.phase)) state.phase = 'proposed';
    // The proposal hash on the fast track covered tasks.md; re-hash so an approved proposal stays approved.
    if (state.gates.proposal.status === 'approved') state.gates.proposal.hash = stageHash(root, change, 'proposal', state);
  }
  saveState(root, change, state);
  return { track: state.track, phase: state.phase };
}

// ---------- validate / gate / review ----------

export function validate(root, change, { stage, project }) {
  let findings;
  if (project) findings = projectFindings(root, project);
  else {
    if (!STAGES.includes(stage)) throw usageError(`--stage must be one of ${STAGES.join(', ')}`);
    findings = changeFindings(root, change, stage);
  }
  findings.push(...configWarnings(root));
  if (errorsOf(findings).length) throw refused(findings, `${errorsOf(findings).length} validation error(s)`);
  return { findings };
}

const GATE_PHASE = { plan: 'planned', tasks: 'tasked', verify: 'verified' };

function requireCoordinator(command) {
  if (process.env.MEDRA_SUBAGENT === '1') {
    throw refused([finding('subagent.forbidden', `medra ${command} cannot be run by a subagent (MEDRA_SUBAGENT=1)`, { remediation: 'Return to the coordinator to run this command' })]);
  }
}

export function gate(root, change, name, { approve, requestChanges, note, by }) {
  requireCoordinator('gate');
  if (!GATES.includes(name)) throw usageError(`Gate must be one of ${GATES.join(', ')}`);
  if (!!approve === !!requestChanges) throw usageError('Pass exactly one of --approve or --request-changes');
  const state = loadState(root, change);
  const who = identity(root, by);
  if (requestChanges) {
    if (!note) throw usageError('--request-changes requires --note');
    const prev = state.gates[name] ?? {};
    state.gates[name] = { status: 'changes-requested', by: who, at: nowIso(), last_approved_at: prev.status === 'approved' ? prev.at : prev.last_approved_at ?? null };
    state.gate_notes.push({ gate: name, by: who, at: nowIso(), note });
    if (name === 'verify') {
      state.verify_fix_rounds = 0;
      state.last_fix_round_at = null;
    }
    saveState(root, change, state);
    return { gate: name, status: 'changes-requested', phase: state.phase };
  }
  const pre = [];
  if (state.track === 'fast' && (name === 'plan' || name === 'tasks')) pre.push(finding('gate.track', `The fast track has no ${name} gate`, { remediation: `Switch to track full via "medra track ${change} full --reason <text>" to use gate ${name}` }));
  if (name === 'plan' && !isApproved(root, change, state, 'proposal')) pre.push(finding('gate.prerequisite', 'Gate proposal must be approved first', { remediation: 'Approve gate proposal before approving plan gate' }));
  if (name === 'tasks' && !isApproved(root, change, state, 'plan')) pre.push(finding('gate.prerequisite', 'Gate plan must be approved first', { remediation: 'Approve gate plan before approving tasks gate' }));
  if (name === 'proposal' && state.track === 'fast' && !fs.existsSync(path.join(changeDir(root, change), 'tasks.md'))) pre.push(finding('gate.prerequisite', 'The fast-track proposal gate covers tasks.md, which is missing', { remediation: 'Create tasks.md before approving the fast-track proposal gate' }));
  if (name === 'verify') {
    const prior = state.track === 'full' ? 'tasks' : 'proposal';
    if (!isApproved(root, change, state, prior)) pre.push(finding('gate.prerequisite', `Gate ${prior} must be approved first`, { remediation: `Approve gate ${prior} before approving gate verify` }));
  }
  if (pre.length) throw refused(pre);
  const findings = changeFindings(root, change, name);
  if (errorsOf(findings).length) throw refused(findings, 'The stage does not validate');
  state.gates[name] = { status: 'approved', by: who, at: nowIso(), hash: stageHash(root, change, name, state), note: note ?? null };
  state.phase = name === 'proposal' ? (state.track === 'fast' ? 'tasked' : 'proposed') : GATE_PHASE[name];
  saveState(root, change, state);
  return { gate: name, status: 'approved', phase: state.phase };
}

export function review(root, change, { report, by }) {
  let file;
  try {
    file = resolveSafePath(root, report);
  } catch {
    throw usageError('report path must stay within project root');
  }
  if (!file) throw usageError('report path must stay within project root');
  const text = readIf(file);
  if (text === null) throw envError(`Report ${report} not found`);
  const r = parseReport(text);
  const verdicts = ['approve', 'request-changes', 'comment', 'pass', 'pass-with-findings', 'fail'];
  const f = [];
  if (!['proposal', 'plan', 'tasks', 'verify', 'security'].includes(r.stage)) f.push(finding('review.report', '**Stage:** must be proposal, plan, tasks, verify or security', { file: report }));
  if (!verdicts.includes(r.verdict)) f.push(finding('review.report', `**Verdict:** must be one of ${verdicts.join(', ')}`, { file: report }));
  if (!r.counts) f.push(finding('review.report', r.stage === 'security' ? '**Counts:** must read "critical <n> · high <n> · medium <n> · low <n> · info <n>"' : '**Counts:** must read "critical <n> · major <n> · minor <n>"', { file: report }));
  if (f.length) throw refused(f);
  const state = loadState(root, change);
  const who = identity(root, by);
  const recordedAt = new Date().toISOString();
  const hash = sha256(text);
  state.reviews.push({
    stage: r.stage,
    by: who,
    at: nowIso(),
    recorded_at: recordedAt,
    hash,
    verdict: r.verdict,
    report: rel(changeDir(root, change), file),
  });
  if (r.verdict === 'request-changes') state.gate_notes.push({ gate: r.stage, by: who, at: nowIso(), report: rel(changeDir(root, change), file) });
  saveState(root, change, state);
  // Beyond flow's { stage, verdict }: what the coordinator checks a sub-agent's response against and
  // renders at the gate, so it need not read the report back.
  const lines = text.split(/\r?\n/);
  const findings = lines.map((l) => /^###\s+([A-Z]+-\d+)\s+\[([a-z]+)\]\s*(.*)$/.exec(l)).filter(Boolean).map(([, id, severity, title]) => ({ id, severity, title: title.trim() }));
  const unverified = lines.filter((l) => /^\|.*\|\s*`?unverified`?\s*\|\s*$/.test(l)).length;
  return { stage: r.stage, verdict: r.verdict, counts: r.counts, findings, ...(r.stage === 'verify' ? { unverified } : {}) };
}

// ---------- tasks ----------

// A verbose test run must not be cut off: Node's 1 MB default kills the command and fakes a failure.
const RUN_BUFFER = 64 * 1024 * 1024;

const ALLOWED_KINDS = {
  tdd: { test: ['red'], other: ['green'] },
  'test-after': { test: ['green'], other: ['green', 'manual'] },
  none: { test: [], other: ['manual'] },
};

/** Collects existing test files named in backticks in a [TEST] task or covering its requirement scenarios. */
function testFilesForTask(root, change, task) {
  const fromDesc = [...task.description.matchAll(/`([^`\s]+)`/g)].map((m) => m[1]).filter((f) => {
    try {
      return fs.statSync(path.join(root, f)).isFile();
    } catch {
      return false;
    }
  });
  const deltas = loadDeltas(changeDir(root, change));
  const reqSet = new Set(task.reqs);
  const sids = Object.values(deltas).flatMap((d) => [...(d.ops.ADDED ?? []), ...(d.ops.MODIFIED ?? [])])
    .filter((b) => reqSet.has(b.id))
    .flatMap((b) => (b.scenarios ?? []).map((s) => s.id).filter(Boolean));
  const fromCov = sids.length
    ? Object.values(coverage(root, sids).locations).flat().map((loc) => loc.replace(/:\d+$/, ''))
    : [];
  return [...new Set([...fromDesc, ...fromCov])].sort();
}

export function sanitizeTestOutput(stdout = '', stderr = '', maxLines = 8) {
  const raw = `${stdout ?? ''}\n${stderr ?? ''}`;
  const stripped = raw.replace(/\u001b\[[0-9;]*[a-zA-Z]/g, '').replace(/\r/g, '');
  const lines = stripped.split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return '';

  const isNoise = (l) =>
    /^npm (notice|warn|info)/i.test(l) ||
    /^npm error (code|path|command failed|A complete log of this run)/i.test(l) ||
    /^npm error$/i.test(l) ||
    /^\s*at\s+node:internal\//.test(l) ||
    /^\[.*\]\s*$/.test(l);

  const filtered = lines.filter((l) => !isNoise(l));
  const pool = filtered.length ? filtered : lines;

  const failurePatterns = [
    /(?:AssertionError|Assertion failed|failed with|Expected:|Received:|FAIL|✕|✖|Error:|TypeError:|ReferenceError:)/i,
  ];
  const firstFailIdx = pool.findIndex((l) => failurePatterns.some((p) => p.test(l)));

  const slice = firstFailIdx >= 0
    ? pool.slice(firstFailIdx, firstFailIdx + maxLines)
    : pool.slice(-maxLines);

  return slice.map((l) => (l.length > 250 ? `${l.slice(0, 247)}...` : l)).join('\n');
}

export function taskDone(root, change, id, { run, evidence, kind, allowTestEdit, reason }) {
  if (!!run === !!evidence) throw usageError('Pass exactly one of --run or --evidence');
  const why = typeof reason === 'string' ? reason.replace(/\s+/g, ' ').trim() : '';
  if (allowTestEdit && !why) {
    throw refused([finding('task.test-edit-reason', `--allow-test-edit needs --reason "<why the locked test may change>"`, { ref: id, remediation: 'Ask the user for the decision, then pass --allow-test-edit --reason "<their reason>"' })]);
  }
  const state = loadState(root, change);
  const file = path.join(changeDir(root, change), 'tasks.md');
  const text = readIf(file);
  if (text === null) throw envError('tasks.md is missing');
  const { tasks } = parseTasks(text);
  const t = tasks.find((x) => x.id === id);
  if (!t) throw refused([finding('task.unknown', `No task ${id}`, { ref: id, remediation: 'Verify task ID against tasks.md' })]);
  if (t.done) throw refused([finding('task.done', `${id} is already done`, { ref: id, remediation: 'Task is already marked done in tasks.md' })]);
  const pending = t.after.filter((a) => !tasks.find((x) => x.id === a)?.done);
  if (pending.length) throw refused([finding('task.after', `${id} is after ${pending.join(', ')}, not done yet`, { ref: id, remediation: `Complete prerequisite tasks first: ${pending.join(', ')}` })]);
  const config = loadConfig(root);
  const mode = config.testing.mode;
  // In tdd, a task tied to no requirement and no mitigation (setup, documentation) has no test of
  // its own to turn green, so it may also be recorded as a manual check.
  const untraced = !t.test && !t.reqs.length && !/\bM-\d{2,}\b/.test(`${t.description} ${t.verify}`);
  const allowed = mode === 'tdd' && untraced ? ['green', 'manual'] : ALLOWED_KINDS[mode][t.test ? 'test' : 'other'];
  if (!allowed.length) throw refused([finding('task.kind', `[TEST] tasks are not used in testing mode ${mode}`, { ref: id, remediation: `In testing mode "${mode}", remove [TEST] flag or adjust config-flow.yaml` })]);
  // `red` and `green` are claims about a run, so only the CLI's own run can record them.
  const k = kind ?? (evidence && allowed.includes('manual') ? 'manual' : allowed[0]);
  if (!allowed.includes(k)) throw refused([finding('task.kind', `${id} needs ${allowed.join(' or ')} evidence in mode ${mode}`, { ref: id, remediation: `Pass --kind ${allowed[0]}` })]);
  if (evidence && k !== 'manual') {
    throw refused([finding('task.evidence', `${id} needs --run for ${k} evidence; --evidence records only a manual check`, { ref: id, remediation: allowed.includes('manual') ? `Pass --run "<focused command>", or --kind manual when the task has no automated check` : `Pass --run "<focused command>" so the CLI observes the ${k} result itself` })]);
  }
  const testEdits = []; // { file, classification, summary, accepted: 'user' | 'additive' }
  const relock = []; // [file, content | null] to re-lock once the checkpoint is recorded
  if (k === 'green' && !t.test && state.test_hashes) {
    const seen = new Set();
    const queue = [...t.after];
    while (queue.length) {
      const dep = queue.pop();
      if (seen.has(dep)) continue;
      seen.add(dep);
      const dt = tasks.find((x) => x.id === dep);
      if (dt) queue.push(...dt.after);
    }
    for (const dt of tasks) if (dt.test && dt.reqs.some((r) => t.reqs.includes(r))) seen.add(dt.id);
    const changed = new Map(); // file -> { cur, c, lockedBy }
    for (const tid of seen) {
      for (const [f, hash] of Object.entries(state.test_hashes[tid] ?? {})) {
        if (changed.has(f)) { changed.get(f).lockedBy.push(tid); continue; }
        const cur = readIf(path.join(root, f));
        if (cur !== null && sha256(cur) === hash) continue;
        const packed = state.test_snapshots?.[hash];
        const c = classifyTestChange(packed ? unpackSnapshot(packed) : null, cur);
        changed.set(f, { cur, c, lockedBy: [tid] });
      }
    }
    if (changed.size) {
      const autoAdditive = config.testing['allow-additive-test-edits'] === true;
      const blocked = [...changed].filter(([, e]) => !(allowTestEdit || (autoAdditive && e.c.classification === 'additive')));
      if (blocked.length) {
        throw refused([...changed].map(([f, e]) => {
          const summary = summarizeChange(f, e.c);
          const decides = e.c.classification === 'additive'
            ? 'Show this diff summary to the user and ask whether the extra lines may stay; only their explicit yes allows `--allow-test-edit --reason "<their reason>"`, otherwise revert the extra lines'
            : 'Revert the edit; this is not a provably additive change, so only an explicit user decision allows `--allow-test-edit --reason "<their reason>"`';
          return finding('task.test-tampered', `${id} changed test file "${f}" locked at red by ${e.lockedBy.join(', ')}: ${summary}`, {
            file: f, ref: id, remediation: decides,
            data: { classification: e.c.classification, diff: { added: e.c.added, removed: e.c.removed, added_tests: e.c.added_tests, removed_tests: e.c.removed_tests, reasons: e.c.reasons }, locked_by: e.lockedBy, accepted_by: 'none' },
          });
        }));
      }
      for (const [f, e] of changed) {
        testEdits.push({ file: f, classification: e.c.classification, summary: summarizeChange(f, e.c), accepted: allowTestEdit ? 'user' : 'additive' });
        relock.push([f, e.cur]);
      }
    }
  }
  let detail;
  if (run) {
    const res = spawnSync(run, { cwd: root, shell: true, env: childEnv(), encoding: 'utf8', timeout: 10 * 60 * 1000, maxBuffer: RUN_BUFFER });
    if (res.error && res.error.code === 'ETIMEDOUT') throw envError(`Command timed out after 10 minutes: ${run}`);
    const code = res.status ?? 1;
    if (code === 127) throw envError(`Command not found: ${run}`);
    const sanitized = sanitizeTestOutput(res.stdout, res.stderr);
    if (k === 'red' && code === 0) throw refused([finding('task.red', `${id} needs a failing run (red), but the command exited 0`, { ref: id, remediation: 'Ensure test fails on unimplemented behavior before marking kind red' })], sanitized || 'Command exited 0');
    if (k === 'green' && code !== 0) throw refused([finding('task.green', `${id} needs a passing run (green), but the command exited ${code}`, { ref: id, remediation: 'Fix code to make tests pass (exit 0) before checkpointing green' })], sanitized || `Command exited ${code}`);
    if (k === 'green' && !t.test) {
      const checks = config.testing.checks ?? [];
      for (const chk of Array.isArray(checks) ? checks : [checks]) {
        if (!chk) continue;
        const cres = spawnSync(chk, { cwd: root, shell: true, env: childEnv(), encoding: 'utf8', timeout: 10 * 60 * 1000, maxBuffer: RUN_BUFFER });
        if (cres.error && cres.error.code === 'ETIMEDOUT') throw envError(`Check timed out after 10 minutes: ${chk}`);
        const ccode = cres.status ?? 1;
        if (ccode !== 127 && ccode !== 0) {
          const csanitized = sanitizeTestOutput(cres.stdout, cres.stderr);
          throw refused([finding('task.check', `${id} passed tests, but check "${chk}" exited ${ccode}`, { ref: id, remediation: `Fix static check issues for "${chk}" to pass (exit 0)` })], csanitized || `Check exited ${ccode}`);
        }
        if (ccode === 127) throw envError(`Check command not found: ${chk}`);
      }
    }
    const tailLines = (sanitized || '').split('\n').filter(Boolean);
    detail = `\`${run.replace(/`/g, "'")}\` exit ${code}${code !== 0 && tailLines.length ? ` — "${tailLines.slice(-3).join(' | ').replace(/"/g, "'").slice(0, 300)}"` : ''}`;
  } else detail = evidence.replace(/\n/g, ' ');
  const warnings = [];
  for (const e of testEdits) {
    if (e.accepted === 'user') detail += ` [test-edited: ${e.summary}; reason "${why.replace(/"/g, "'").slice(0, 300)}"]`;
    else detail += ` [test-edit-additive: ${e.summary}]`;
    warnings.push(finding('task.test-edited', `${id} ${e.accepted === 'user' ? 'was allowed' : 'accepted (testing.allow-additive-test-edits)'} to change a locked test: ${e.summary}`, { file: e.file, ref: id, severity: 'warning' }));
  }
  if (relock.length) {
    state.test_snapshots ??= {};
    for (const [f, cur] of relock) {
      for (const hashes of Object.values(state.test_hashes)) {
        if (!(f in hashes)) continue;
        if (cur === null) delete hashes[f];
        else hashes[f] = sha256(cur);
      }
      if (cur !== null) state.test_snapshots[sha256(cur)] = packSnapshot(cur);
    }
  }
  if (k === 'red' && t.test) {
    const files = testFilesForTask(root, change, t);
    if (files.length) {
      state.test_hashes ??= {};
      state.test_snapshots ??= {};
      const texts = files.map((f) => [f, readText(path.join(root, f))]);
      state.test_hashes[id] = Object.fromEntries(texts.map(([f, x]) => [f, sha256(x)]));
      for (const [, x] of texts) state.test_snapshots[sha256(x)] = packSnapshot(x);
    }
  }
  if (state.test_snapshots) {
    const live = new Set(Object.values(state.test_hashes ?? {}).flatMap((h) => Object.values(h)));
    for (const h of Object.keys(state.test_snapshots)) if (!live.has(h)) delete state.test_snapshots[h];
  }
  writeAtomic([[file, tickTask(text, id, `- evidence ${k} ${today()}: ${detail}`)]]);
  if (['tasked', 'proposed'].includes(state.phase)) state.phase = 'implementing';
  state.last_task_done_at = new Date().toISOString();
  saveState(root, change, state);
  const { next_task, parallel_batch, remaining } = nextTaskPayload(root, change, state);
  return { task: id, kind: k, remaining, next: next_task ? next_task.id : null, next_task, ...(parallel_batch ? { parallel_batch } : {}), ...(warnings.length ? { warnings } : {}) };
}

// ---------- suite ----------

/**
 * Runs the test suite and records the outcome with a fingerprint of the change's code, so
 * `verify.suite` can tell a run on this exact code from one that predates an edit.
 *
 * Without `testing.affected` it runs `testing.command` (unfocused) and every `testing.checks`
 * command. With it, `testing.selection` says what the plan does: `dry-run` (the default) runs the
 * whole suite and records what a focused run would have chosen; `enforce` runs only the plan's
 * commands; `off` ignores it. `opts.full` forces the whole suite (widening a run the reviewer could
 * not rely on). A green whole-suite run on this exact code satisfies any plan.
 */
export function suite(root, change, opts = {}) {
  let state = loadState(root, change);
  const { testing } = loadConfig(root);
  const full = fullCommands(testing);
  const configured = Array.isArray(testing.affected) && testing.affected.length > 0;
  const selection = !configured ? 'off' : opts.full ? 'full' : ['off', 'dry-run', 'enforce'].includes(testing.selection) ? testing.selection : 'dry-run';
  const plan = configured && (selection === 'dry-run' || selection === 'enforce') ? affectedPlan(root, state.diff_base ?? 'none', testing) : null;
  const commands = selection === 'enforce' && plan ? plan.commands : full;
  if (!commands.length && !configured) return { ran: [], skipped: true };
  const narrowed = selection === 'enforce' && plan;
  const evidence = configured ? {
    selection,
    scope: narrowed ? plan.scope : 'full',
    confidence: narrowed ? plan.confidence : 'low',
    ran: commands,
    skipped: narrowed ? plan.skipped : [],
    reasons: plan?.reasons ?? [],
    ...(selection === 'dry-run' && plan ? { would_have: { scope: plan.scope, commands: plan.commands, skipped: plan.skipped, confidence: plan.confidence } } : {}),
    ...(opts.full ? { expanded: true } : {}),
  } : null;
  // Agents whose shell tool returns before a long suite ends tend to start it again. A second
  // call waits for the run in flight, and a green run on this exact code is reused, not repeated.
  const lock = suiteLock(root, change);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const whole = (s) => !s.evidence || s.evidence.scope === 'full';
  const covers = (s) => (opts.full ? same(s.commands, full) && whole(s) : same(s.commands, commands) || (same(s.commands, full) && whole(s)));
  const reusable = (s) => s && s.exit === 0 && s.fingerprint && covers(s) && s.fingerprint === fingerprint(root, state);
  for (;;) {
    if (lock.waitForOther()) state = loadState(root, change);
    if (reusable(state.suite)) return { ran: [], exit: 0, reused: true, at: state.suite.at, ...(state.suite.evidence ? { evidence: state.suite.evidence } : {}) };
    if (lock.take()) break;
  }
  try { return runSuite(root, change, state, commands, evidence); } finally { lock.release(); }
}

function suiteLock(root, change) {
  const file = path.join(os.tmpdir(), `medra-suite-${crypto.createHash('sha256').update(`${path.resolve(root)}\0${change}`).digest('hex').slice(0, 16)}.lock`);
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
  const holder = () => { try { const pid = Number(fs.readFileSync(file, 'utf8')); return pid && pid !== process.pid && alive(pid) ? pid : null; } catch { return null; } };
  const nap = new Int32Array(new SharedArrayBuffer(4));
  return {
    /** Blocks while another process runs this change's suite; true when it waited. */
    waitForOther() {
      if (!holder()) return false;
      while (holder()) Atomics.wait(nap, 0, 0, 2000);
      return true;
    },
    /** Claims the lock; false when another process claimed it first. */
    take() {
      try { fs.writeFileSync(file, String(process.pid), { flag: 'wx' }); return true; } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        if (!holder()) { try { fs.unlinkSync(file); } catch { /* raced */ } }
        return false;
      }
    },
    release() { try { if (Number(fs.readFileSync(file, 'utf8')) === process.pid) fs.unlinkSync(file); } catch { /* gone */ } },
  };
}

function runSuite(root, change, state, commands, evidence) {
  const results = [];
  const started = Date.now();
  for (const command of commands) {
    const t0 = Date.now();
    const res = spawnSync(command, { cwd: root, shell: true, env: childEnv(), encoding: 'utf8', timeout: 30 * 60 * 1000, maxBuffer: RUN_BUFFER });
    if (res.error && res.error.code === 'ETIMEDOUT') throw envError(`Command timed out after 30 minutes: ${command}`);
    const code = res.status ?? 1;
    if (code === 127) throw envError(`Command not found: ${command}`);
    if (code !== 0) {
      state.suite = { at: nowIso(), exit: code, command, ...(evidence ? { evidence: { ...evidence, seconds: Math.round((Date.now() - started) / 1000), results, failed: command } } : {}) };
      saveState(root, change, state);
      throw refused([finding('suite.failed', `"${command}" exited ${code}`, { ref: change, remediation: 'Fix the failure and run the suite again' })], sanitizeTestOutput(res.stdout, res.stderr, 20) || `Command exited ${code}`);
    }
    results.push({ command, seconds: Math.round((Date.now() - t0) / 1000) });
  }
  const recorded = evidence ? { ...evidence, seconds: Math.round((Date.now() - started) / 1000), results } : null;
  state.suite = { at: nowIso(), exit: 0, commands, fingerprint: fingerprint(root, state), ...(recorded ? { evidence: recorded } : {}) };
  saveState(root, change, state);
  return { ran: commands, exit: 0, ...(recorded ? { evidence: recorded } : {}) };
}

// ---------- testmap (skill helper, not a flow verb) ----------

const mappedWorkspaces = (root) => (loadConfig(root).testing.affected ?? []).filter((d) => d && d.strategy === 'dotnet' && d.testmap?.projects?.length);

/** `testmap build`: run each mapped test project's groups under the coverage tool and keep the lines they execute. */
export function testmapBuild(root, opts = {}) {
  const defs = mappedWorkspaces(root).filter((d) => !opts.workspace || d.root === opts.workspace);
  if (!defs.length) throw refused([finding('testmap.config', 'No workspace has testing.affected[].testmap.projects set', { remediation: 'Add testmap: { projects: [<test project name>] } to a dotnet workspace of testing.affected' })]);
  const built = [];
  for (const def of defs) {
    const projects = dotnetTestProjects(root, def.root, def.testmap.projects);
    const missing = def.testmap.projects.filter((_, i) => !projects[i]);
    if (missing.length) throw refused([finding('testmap.project', `No project named ${missing.join(', ')} under ${def.root}`, { remediation: 'Name test projects as their .csproj files are named' })]);
    let map;
    try { map = buildMap(root, def.root, def, projects, { log: (m) => process.stderr.write(`testmap: ${m}\n`) }); } catch (e) { throw refused([finding('testmap.build', e.message, { remediation: 'Build the solution first (the map runs with --no-build), and check the coverage tool is installed' })]); }
    const file = writeMap(root, def.root, map);
    built.push({ workspace: def.root, file: path.relative(root, file).split(path.sep).join('/'), commit: map.commit, dirty: map.dirty.length, projects: Object.fromEntries(Object.entries(map.projects).map(([n, p]) => [n, { tests: p.total, groups: p.groups.length, seconds: p.groups.reduce((s, g) => s + g.seconds, 0) }])) });
  }
  return { built };
}

/** `testmap status`: whether each map can be used now, and why not. */
export function testmapStatus(root) {
  return { maps: mappedWorkspaces(root).map((d) => {
    const r = loadMap(root, d.root, d.testmap);
    return r.map
      ? { workspace: d.root, usable: true, file: path.relative(root, mapPath(root, d.root)).split(path.sep).join('/'), commit: r.map.commit, built_at: r.map.built_at, dirty_files: r.map.dirty.length, projects: Object.fromEntries(Object.entries(r.map.projects).map(([n, p]) => [n, { tests: p.total, groups: p.groups.length }])) }
      : { workspace: d.root, usable: false, reason: r.reason };
  }) };
}

// ---------- affected (skill helper, not a flow verb) ----------

/** The test plan for the change as it is now (`testing.affected`), run by nothing: what a focused suite would be. */
export function affectedCmd(root, change) {
  const state = loadState(root, change);
  const plan = affectedPlan(root, state.diff_base ?? 'none', loadConfig(root).testing);
  return plan ?? { scope: 'full', configured: false, reasons: ['testing.affected is not configured'] };
}

// ---------- preflight (skill helper, not a flow verb) ----------

/**
 * Everything verify checks before a round, in one call: every task done, no open blocker, the tasks
 * stage valid, the deltas still merging, then the full suite (the slow step, last). Unlike
 * `archive --dry-run` it does not need the verify gate, which is still pending at this point.
 * Not ready → exit 1 with the findings (3 on a merge conflict, as archive). Ready → what the
 * round's payload needs, so the coordinator reads no state file.
 */
export function preflight(root, change, opts = {}) {
  const state = loadState(root, change);
  const tasks = loadTasks(root, change)?.tasks ?? [];
  const open = tasks.filter((t) => !t.done).map((t) => t.id);
  const problems = [];
  if (open.length) problems.push(finding('preflight.tasks', `${open.length} task(s) not done: ${open.join(', ')}`, { ref: change, remediation: 'Go back to apply' }));
  const blockers = state.blockers.filter((b) => !b.resolved);
  if (blockers.length) problems.push(finding('preflight.blockers', `${blockers.length} open blocker(s): ${blockers.map((b) => b.task).join(', ')}`, { ref: change, remediation: 'Ask the user about each blocker, then apply' }));
  problems.push(...errorsOf(changeFindings(root, change, 'tasks')));
  if (problems.length) throw refused(problems, 'Not ready for verify');
  const { conflicts } = planMerge(root, changeDir(root, change));
  if (conflicts.length) throw new MedraError(EXIT.CONFLICT, `${conflicts.length} merge conflict(s)`, { conflicts, findings: mergeFindings(root, change) });
  const suiteResult = suite(root, change, opts);
  const reviews = path.join(changeDir(root, change), 'reviews');
  const rounds = fs.existsSync(reviews) ? fs.readdirSync(reviews).map((f) => Number(/-(?:verify|security)-agent-r(\d+)\.md$/.exec(f)?.[1] ?? 0)) : [];
  const fresh = loadState(root, change);
  const round = Math.max(0, ...rounds) + 1;
  const date = today();
  const security = securityRelevance(root, change);
  const dir = docsRel('changes', change);
  const reportPaths = { reviewer: `${dir}/reviews/${date}-verify-agent-r${round}.md`, ...(security === 'relevant' ? { security: `${dir}/reviews/${date}-security-agent-r${round}.md` } : {}) };
  // `## Dispatched` lines still `sent` whose report is not on disk: a receiver may still be running.
  const handoff = readIf(path.join(changeDir(root, change), 'handoff.md')) ?? '';
  // Only verify receivers count: an `apply` implementer or a `plan` check left `sent` is not a
  // reviewer in flight, and counting it would make verify wait for a report that never comes.
  const pending = handoff.split(/\r?\n/).filter((l) => /^- verify\b.*·\s*sent\s*$/.test(l)).filter((l) => {
    const m = /(reviews\/[^\s·]+\.md)/.exec(l);
    return m && !fs.existsSync(path.join(changeDir(root, change), m[1]));
  }).map((l) => l.slice(2).trim());
  return {
    ready: true,
    change,
    tasks: { total: tasks.length, done: tasks.length },
    suite: suiteResult,
    ...(suiteResult.evidence ? { review_suite: { suite: 'green', suite_scope: suiteResult.evidence.scope, suite_ran: suiteResult.evidence.ran, suite_skipped: suiteResult.evidence.skipped } } : {}),
    security,
    diff_base: fresh.diff_base ?? 'none',
    round,
    report_paths: reportPaths,
    pending_dispatch: pending,
    next: pending.length
      ? 'a verify receiver of an earlier dispatch has no report yet: wait for it, do not dispatch another'
      : `dispatch the reviewer${security === 'relevant' ? ' and the security audit' : ''} now, in one message, then check the responses (verify.md §2): this needs no go-ahead from the user`,
    head: git(root, ['rev-parse', '--short', 'HEAD']),
    today: date,
    language: loadConfig(root).language,
    verify_fix_rounds: Number(fresh.verify_fix_rounds || 0),
    uncovered: loadConfig(root).testing.mode === 'none' ? [] : coverage(root, changeScenarios(root, change)).uncovered,
  };
}

function isReportNewerThanFix(root, change, state, report, lastFixMs) {
  if (!report) return false;
  const freshness = reportFreshness(root, change, state, report, lastFixMs);
  return !freshness.hashMismatch && freshness.timestampMs > lastFixMs;
}

export function verifyFix(root, change) {
  requireCoordinator('verify-fix');
  const state = loadState(root, change);
  const lastDoneMs = state.last_task_done_at ? Date.parse(state.last_task_done_at) : 0;
  const lastFixMs = state.last_fix_round_at ? Date.parse(state.last_fix_round_at) : 0;
  const report = latestReport(root, change, 'verify');
  const secRelevant = securityRelevance(root, change) === 'relevant';
  const sec = secRelevant ? latestReport(root, change, 'security') : null;

  if (lastFixMs && (!isReportNewerThanFix(root, change, state, report, lastFixMs) || (secRelevant && !isReportNewerThanFix(root, change, state, sec, lastFixMs)))) {
    throw refused([finding('verify.fix-open', 'An open verify fix round is already awaiting re-verification', { ref: change, remediation: 'Re-run reviewer/security verification before starting another fix round' })]);
  }

  if (Number(state.verify_fix_rounds || 0) >= 1) {
    throw refused([finding('verify.fix-limit', 'Maximum verify fix rounds (1) already used', { ref: change, remediation: 'Proceed to the verify gate or request changes via `medra gate <change> verify --request-changes --note "..."`' })]);
  }

  const freshFloor = Math.max(lastDoneMs || 0, lastFixMs || 0);
  if (!report || !reportFreshness(root, change, state, report, freshFloor).fresh || (secRelevant && (!sec || !reportFreshness(root, change, state, sec, freshFloor).fresh))) {
    throw refused([finding('verify.report', 'No current verify review report with blocking findings', { ref: change, remediation: 'Run /medra:verify review before recording a fix round' })]);
  }

  const blocking = errorsOf(verifyFindings(root, change, state));
  if (blocking.length === 0) {
    throw refused([finding('verify.no-blockers', 'No blocking verify findings require a fix round', { ref: change, remediation: 'Proceed to the verify gate instead of running verify-fix' })]);
  }

  state.verify_fix_rounds = Number(state.verify_fix_rounds || 0) + 1;
  state.last_fix_round_at = new Date().toISOString();
  saveState(root, change, state);
  return {
    ok: true,
    change,
    verify_fix_rounds: state.verify_fix_rounds,
    last_fix_round_at: state.last_fix_round_at,
  };
}


export function taskBlock(root, change, id, { note }, unblock = false) {
  const state = loadState(root, change);
  if (!loadTasks(root, change)?.tasks.find((t) => t.id === id)) throw refused([finding('task.unknown', `No task ${id}`, { ref: id })]);
  if (unblock) {
    const open = state.blockers.filter((b) => b.task === id && !b.resolved);
    if (!open.length) throw refused([finding('task.unblock', `${id} has no open blocker`, { ref: id })]);
    for (const b of open) { b.resolved = true; b.resolved_at = nowIso(); }
  } else {
    if (!note) throw usageError('--note is required');
    state.blockers.push({ task: id, at: nowIso(), note, resolved: false });
  }
  saveState(root, change, state);
  const { next_task, parallel_batch, remaining } = nextTaskPayload(root, change, state);
  return { task: id, blocked: !unblock, remaining, next: next_task ? next_task.id : null, next_task, ...(parallel_batch ? { parallel_batch } : {}) };
}



// ---------- coverage ----------

export function coverageCmd(root, change, { all }) {
  if (all) {
    const ids = Object.values(loadLivingSpecs(root)).flatMap((s) => s.requirements.flatMap((r) => (r.scenarios ?? []).map((x) => x.id).filter(Boolean)));
    return coverage(root, ids);
  }
  if (!change) throw usageError('Pass a change name or --all');
  loadState(root, change);
  return coverage(root, changeScenarios(root, change));
}

// ---------- constitution ----------

export function ratify(root, { bump, note, source = 'init', by }) {
  if (!note) throw usageError('--note is required');
  const file = constitutionPath(root);
  const text = readIf(file);
  if (text === null) throw envError(`${docsRel('constitution.md')} is missing`);
  const findings = projectFindings(root, 'constitution');
  if (errorsOf(findings).length) throw refused(findings);
  const c = parseConstitution(text);
  const first = c.status !== 'ratified';
  let version = '1.0';
  if (!first) {
    if (!['major', 'minor'].includes(bump)) throw usageError('An amendment requires --bump major|minor');
    const [ma, mi] = c.version.split('.').map(Number);
    version = bump === 'major' ? `${ma + 1}.0` : `${ma}.${mi + 1}`;
  }
  const changeText = by ? `${note} (${identity(root, by)})` : note;
  writeAtomic([[file, ratifyConstitution(text, { version, date: today(), change: changeText, source, first })]]);
  return { version };
}

// ---------- learn ----------

export function learn(root, action, args, opts) {
  const store = loadLearnings(root);
  const entries = store.entries;
  const config = loadConfig(root).learning;
  const seq = archiveSequence(root);
  const get = (id) => {
    const e = entries.find((x) => x.id === id);
    if (!e) throw refused([finding('learn.unknown', `No learning ${id}`, { ref: id })]);
    return e;
  };
  const active = () => entries.filter((e) => e.section === 'Active');
  switch (action) {
    case 'add': {
      if (!['lesson', 'preference'].includes(opts.type)) throw usageError('--type must be lesson or preference');
      for (const k of ['title', 'statement', 'change']) if (!opts[k]) throw usageError(`--${k} is required`);
      const stages = listOpt(opts.stages);
      const bad = stages.filter((s) => !LEARN_STAGES.includes(s));
      if (bad.length) throw usageError(`Unknown stage(s): ${bad.join(', ')}`);
      const e = {
        id: nextLearningId(entries), type: opts.type, title: opts.title, statement: opts.statement, section: 'Active',
        scope: { capabilities: listOpt(opts.capabilities), paths: listOpt(opts.paths), stages },
        evidence: [opts.change], occurrences: 1, lastSeen: seq,
      };
      entries.push(e);
      saveLearnings(root, entries);
      return { id: e.id };
    }
    case 'bump': {
      if (!opts.change) throw usageError('--change is required');
      const e = get(args[0]);
      e.occurrences += 1;
      if (!e.evidence.includes(opts.change)) e.evidence.push(opts.change);
      e.lastSeen = seq;
      saveLearnings(root, entries);
      return { id: e.id, occurrences: e.occurrences };
    }
    case 'merge': {
      if (!opts.into) throw usageError('--into is required');
      const src = get(args[0]);
      const dst = get(opts.into);
      dst.occurrences += src.occurrences;
      dst.evidence = [...new Set([...dst.evidence, ...src.evidence])];
      dst.lastSeen = Math.max(dst.lastSeen, src.lastSeen);
      src.section = 'Retired';
      src.retired = `merged into ${dst.id}`;
      saveLearnings(root, entries);
      return { id: src.id, into: dst.id };
    }
    case 'retire': {
      if (!opts.reason) throw usageError('--reason is required');
      const e = get(args[0]);
      e.section = 'Retired';
      e.retired = opts.reason;
      saveLearnings(root, entries);
      return { id: e.id };
    }
    case 'promote': {
      if (!opts.article || !ROMAN.includes(opts.article)) throw usageError('--article must be a Roman numeral');
      const e = get(args[0]);
      const c = constitutionOf(root);
      if (!c.articles.some((a) => a.roman === opts.article)) throw refused([finding('learn.article', `The constitution has no Article ${opts.article}`)]);
      e.section = 'Promoted';
      e.promoted = `Article ${opts.article} (v${c.version})`;
      saveLearnings(root, entries);
      return { id: e.id, article: opts.article };
    }
    case 'status': {
      const a = active();
      return {
        active: a.length, max_active: config.max_active, over_budget: a.length > config.max_active,
        stale: a.filter((e) => seq - e.lastSeen >= config.stale_after).map((e) => e.id).slice(0, config.max_active),
        candidates: a.filter((e) => e.type === 'lesson' && e.occurrences >= config.promote_after).length,
      };
    }
    case 'candidates':
      return { candidates: active().filter((e) => e.type === 'lesson' && e.occurrences >= config.promote_after).map(({ id, title, occurrences }) => ({ id, title, occurrences })) };
    default:
      throw usageError(`Unknown learn action "${action}"`);
  }
}

// ---------- update ----------

