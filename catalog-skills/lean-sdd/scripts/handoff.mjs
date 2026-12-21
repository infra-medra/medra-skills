#!/usr/bin/env node
/**
 * Write, show, or clear a tiny `.sdd/handoff.md` snapshot for compaction safety.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseFrontmatter } from "./check_spec.mjs";

function parseArgs(argv) {
  const args = { cmd: argv[0], root: process.cwd(), file: null, spec: null, next: "", decision: "", verifyCmd: "", blockers: "", resizingReason: "" };
  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--root") args.root = argv[++i];
    else if (a === "--file") args.file = argv[++i];
    else if (a === "--spec") args.spec = argv[++i];
    else if (a === "--next") args.next = argv[++i];
    else if (a === "--decision") args.decision = argv[++i];
    else if (a === "--verify-cmd") args.verifyCmd = argv[++i];
    else if (a === "--blockers") args.blockers = argv[++i];
    else if (a === "--resizing-reason") args.resizingReason = argv[++i];
  }
  return args;
}

function summarizeSpec(specPath) {
  const text = fs.readFileSync(specPath, "utf8");
  const meta = parseFrontmatter(text);
  const status = meta.status ?? "unknown";
  const done = [];
  const pending = [];
  for (const m of text.matchAll(/^\s*[-*]\s*\[([ xX])\]\s*\*\*(AC-\d+):\*\*\s*(.+)$/gm)) {
    if (m[1].toLowerCase() === "x") done.push(m[2]);
    else pending.push(`${m[2]}: ${m[3].trim().slice(0, 80)}`);
  }
  return { status, done, pending };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.cmd || args.cmd === "-h" || args.cmd === "--help") {
    console.log("Usage: handoff.mjs <write|show|clear> [--root <dir>] [--file <path>] [--spec <path> --next <step> --blockers <text>]");
    process.exit(0);
  }
  const target = args.file ?? path.join(args.root, ".sdd", "handoff.md");

  if (args.cmd === "show") {
    if (!fs.existsSync(target)) {
      console.log("No active handoff.");
      process.exit(0);
    }
    process.stdout.write(fs.readFileSync(target, "utf8"));
    process.exit(0);
  }

  if (args.cmd === "clear") {
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
      console.log(`CLEARED ${target}`);
    } else {
      console.log("No active handoff.");
    }
    process.exit(0);
  }

  if (args.cmd === "write") {
    if (!args.spec || !fs.existsSync(args.spec)) {
      console.error(`ERROR: spec not found: ${args.spec}`);
      process.exit(1);
    }
    const { status, done, pending } = summarizeSpec(args.spec);
    const stamp = new Date().toISOString().slice(0, 16) + "Z";
    const lines = [
      "# Handoff",
      "",
      `- **Updated:** ${stamp}`,
      `- **Spec:** \`${args.spec}\` (\`status: ${status}\`)`,
      `- **AC done:** ${done.length ? done.join(", ") : "none"}`,
    ];
    if (pending.length) {
      lines.push("- **AC pending:**");
      for (const item of pending.slice(0, 6)) lines.push(`  - ${item}`);
    } else {
      lines.push("- **AC pending:** none");
    }
    if (args.decision) lines.push(`- **Last decision:** ${args.decision.trim()}`);
    if (args.resizingReason) lines.push(`- **Re-sizing reason:** ${args.resizingReason.trim()}`);
    if (args.blockers) lines.push(`- **Blockers:** ${args.blockers.trim()}`);
    if (args.verifyCmd) lines.push(`- **Verify:** \`${args.verifyCmd.trim()}\``);
    lines.push(`- **Next:** ${args.next.trim()}`);

    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, lines.join("\n") + "\n", "utf8");
    console.log(`WROTE ${target} (${lines.length} lines)`);
    process.exit(0);
  }

  console.error(`ERROR: unknown command '${args.cmd}'.`);
  process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
