// How the main session touched files: through the runtime's file tools, or through the shell.
// A shell call that reads or writes files is a call the user's "allow the engine" rule does not
// cover (engine.md §Permission prompts), so each one is a likely approval prompt outside the eval.
// Sub-agent calls are left out: the implementer and reviewer run tests and the engine by design.

const ENGINE = /\bmedra\.mjs\b/;
const TEST = /\b(npm\s+(run\s+)?test|node\s+--test|npx\s+(vitest|jest))\b/;
const READ = /\b(cat|head|tail|less|awk|grep|rg|find|ls|wc|tree|diff|stat)\b|\bsed\s+-n\b/;
// A redirect to a file (not >&2, 2>&1 or /dev/null), an in-place edit, a script fed by stdin or -c,
// or a command that creates, moves or deletes files.
const WRITE = /(?:^|[^<>&\d])>>?\s*(?!&|\/dev\/null)\S|\bsed\s+-i\b|\bperl\s+-\w*i\b|\btee\b|\b(python3?|node|ruby|perl)\s+(-\s|-c\b|-e\b|-\s*<<)|\b(mkdir|cp|mv|rm|touch)\s/;

/** The command without heredoc bodies, so a script's text is not read as shell. */
function stripHeredocs(cmd) {
  const lines = cmd.split('\n');
  const out = [];
  let end = null;
  for (const line of lines) {
    if (end) { if (line.trim() === end) end = null; continue; }
    out.push(line);
    const m = line.match(/<<-?\s*['"]?(\w+)['"]?/);
    if (m) end = m[1];
  }
  return out.join('\n');
}

/** One shell command's kind: engine/test only, file write, file read, or other. */
export function shellKind(command) {
  const shell = stripHeredocs(command);
  if (WRITE.test(shell)) return 'write';
  if (READ.test(shell)) return 'read';
  const parts = shell.split(/&&|\|\||;|\||\n/).map((s) => s.trim()).filter(Boolean)
    .filter((s) => !/^(cd|echo|exit|true|S=|M=|export)\b/.test(s));
  if (parts.length && parts.every((s) => ENGINE.test(s) || TEST.test(s))) return 'engine';
  return 'other';
}

/**
 * Per-run counts for the main session. `native_reads` is null when the driver does not report
 * file-tool reads (only Claude Code's Read/Glob/Grep are counted).
 */
export function fileOps({ commands = [], edits = [], nativeReads = null }) {
  const main = commands.filter((c) => !c.sub);
  const kinds = main.map((c) => shellKind(c.command));
  const n = (k) => kinds.filter((x) => x === k).length;
  return {
    shell_calls: main.length,
    shell_engine: n('engine'),
    shell_file_reads: n('read'),
    shell_file_writes: n('write'),
    shell_other: n('other'),
    native_edits: edits.filter((e) => !e.sub).length,
    native_reads: nativeReads,
  };
}
