// Turn a user spec into concrete skill refs { source, path, name, tech? }.
//   dotnet                         → every candidate skill of technology "dotnet"
//   dotnet-skills/csharp-expert    → skill named csharp-expert in source dotnet-skills
//   dotnet-skills:plugins/x/skills/y → exact folder in a source
import path from 'node:path';
import { CliError, EXIT } from '../util.js';
import { candidatesFor, findTechnology } from './catalog.js';
import { listSourceSkills } from './sources.js';

export function parseSpec(spec) {
  const s = String(spec);
  const colon = s.indexOf(':');
  if (colon > 0 && !s.includes('://')) return { kind: 'path', source: s.slice(0, colon), path: s.slice(colon + 1).replace(/^\/+|\/+$/g, '') };
  const slash = s.indexOf('/');
  if (slash > 0) return { kind: 'skill', source: s.slice(0, slash), name: s.slice(slash + 1) };
  return { kind: 'tech', query: s };
}

export function resolveSpec(spec, { techs, sources, env, ref }) {
  const p = parseSpec(spec);
  if (p.kind === 'tech') {
    const t = findTechnology(p.query, techs);
    if (!t) throw new CliError(EXIT.USAGE, `"${spec}" is not a known technology; try \`medra-skills tech search ${spec}\` or use <source>/<skill>`);
    const refs = candidatesFor(t.id, techs, sources).filter((c) => c.source_known);
    return { tech: t, refs };
  }
  const source = sources.get(p.source);
  if (!source) throw new CliError(EXIT.USAGE, `unknown source: ${p.source}`);
  if (p.kind === 'path') {
    if (p.path.split('/').some((seg) => seg === '..' || seg === '.')) throw new CliError(EXIT.USAGE, `invalid skill path: ${p.path}`);
    return { tech: null, refs: [{ source: source.id, path: p.path, name: path.posix.basename(p.path) || p.source }] };
  }
  for (const t of techs.values()) {
    const hit = t.skills.find((s) => s.source === source.id && path.posix.basename(s.path) === p.name);
    if (hit) return { tech: null, refs: [{ source: source.id, path: hit.path, name: p.name }] };
  }
  const listed = listSourceSkills(source, { env, ref }).skills.filter((s) => s.name === p.name);
  if (!listed.length) throw new CliError(EXIT.REFUSED, `skill "${p.name}" not found in source ${source.id}`);
  if (listed.length > 1) throw new CliError(EXIT.USAGE, `skill "${p.name}" is ambiguous in ${source.id}: ${listed.map((s) => s.path).join(', ')}; use ${source.id}:<path>`);
  return { tech: null, refs: [{ source: source.id, path: listed[0].path, name: p.name }] };
}
