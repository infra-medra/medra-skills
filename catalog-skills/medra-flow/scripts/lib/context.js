// Ported from @medra.dev/flow 2.2.0 cli/src/context.js: only what the ported commands need
// (the archive index path and the `next_task` payload of `task done` / `task block`).
// flow's `index` and `context` packs are not ported: the skill's references say what to read.
import { docsPath } from './core.js';
import { loadLivingSpecs, loadDeltas } from './specs.js';
import { changeDir, loadState, loadTasks, readyBatch } from './change.js';

export const archiveIndexPath = (root) => docsPath(root, 'changes', 'archive', 'INDEX.md');

export function nextTaskPayload(root, change, state = loadState(root, change), specs = loadLivingSpecs(root), deltas = loadDeltas(changeDir(root, change))) {
  const parsed = loadTasks(root, change);
  const tasks = parsed?.tasks ?? [];
  const batch = readyBatch(tasks, state);
  const remaining = tasks.filter((x) => !x.done).length;
  if (!batch.length) return { next_task: null, parallel_batch: null, remaining };
  const deltaMap = new Map();
  for (const d of Object.values(deltas)) {
    for (const blocks of Object.values(d.ops)) {
      for (const b of blocks) if (b.id) deltaMap.set(b.id, b.raw.join('\n'));
    }
  }
  const blockFor = (id) => {
    if (deltaMap.has(id)) return deltaMap.get(id);
    for (const s of Object.values(specs)) { const l = s.requirements.find((x) => x.id === id); if (l) return l.raw.join('\n'); }
    return null;
  };
  const isBatch = batch.length > 1;
  const seenReqs = new Set();
  const toPayload = (t) => {
    const reqs = [];
    for (const reqId of t.reqs) {
      if (!isBatch || !seenReqs.has(reqId)) {
        const b = blockFor(reqId);
        if (b) { reqs.push(b); seenReqs.add(reqId); }
      }
    }
    return { id: t.id, line: parsed.lines[t.index], requirements: reqs, phase_title: t.phase };
  };
  const mapped = batch.map(toPayload);
  return {
    next_task: isBatch ? { id: mapped[0].id, line: mapped[0].line, phase_title: mapped[0].phase_title, requirements: [] } : mapped[0],
    parallel_batch: isBatch ? mapped : null,
    remaining,
  };
}
