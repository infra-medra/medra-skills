// Dependencies between technologies (catalog `related`) → skills to add with a technology.
// Recursive, cycle-aware (cycles are reported, not fatal: dotnet ↔ csharp is legitimate), deduplicated.
export function resolveTechDeps(rootIds, techs) {
  const order = [];
  const cycles = [];
  const state = new Map(); // id → 'visiting' | 'done'
  const missing = [];
  const visit = (id, trail) => {
    const s = state.get(id);
    if (s === 'done') return;
    if (s === 'visiting') { cycles.push([...trail.slice(trail.indexOf(id)), id]); return; }
    const t = techs.get(id);
    if (!t) { missing.push(id); return; }
    state.set(id, 'visiting');
    for (const dep of t.related ?? []) visit(dep, [...trail, id]);
    state.set(id, 'done');
    order.push(id);
  };
  for (const id of rootIds) visit(id, []);
  const roots = new Set(rootIds);
  return { order, added: order.filter((id) => !roots.has(id)), cycles, missing };
}

/**
 * Conflicts inside a plan or against installed entries: the same skill name from a different source path.
 * planned: [{ name, source, path }], installed: { name: lockEntry }
 */
export function findConflicts(planned, installed = {}) {
  const conflicts = [];
  const byName = new Map();
  for (const p of planned) {
    const prev = byName.get(p.name);
    if (prev && (prev.source !== p.source || prev.path !== p.path)) conflicts.push({ name: p.name, a: `${prev.source}:${prev.path}`, b: `${p.source}:${p.path}` });
    else byName.set(p.name, p);
    const inst = installed[p.name];
    if (inst && (inst.source !== p.source || inst.path !== p.path)) conflicts.push({ name: p.name, a: `${inst.source}:${inst.path} (installed)`, b: `${p.source}:${p.path}` });
  }
  return conflicts;
}
