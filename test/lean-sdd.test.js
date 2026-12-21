import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPTS = path.join(REPO_ROOT, "catalog-skills", "lean-sdd", "scripts");

function runNode(script, args, cwd) {
  return spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args], {
    cwd,
    encoding: "utf8",
  });
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe("check_spec.mjs", () => {
  it("passes a valid small mini-spec within budget", () => {
    const dir = makeTempDir("lean-sdd-spec-");
    try {
      const spec = path.join(dir, "001-trim.md");
      fs.writeFileSync(
        spec,
        `---
id: 001-trim
title: Trim blank names
status: draft
size: small
security: none
---

# Trim blank names

## Goal
Trim leading and trailing spaces in display names.

## Acceptance Criteria
- [ ] **AC-1:** Given "  Ana  ", returns "Ana".

## Non-Goals
- No schema changes.
`,
        "utf8"
      );
      const res = runNode("check_spec.mjs", [spec], dir);
      assert.equal(res.status, 0, res.stdout + res.stderr);
      assert.match(res.stdout, /\[OK\]/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails when Non-Goals section is missing", () => {
    const dir = makeTempDir("lean-sdd-spec-");
    try {
      const spec = path.join(dir, "002-missing.md");
      fs.writeFileSync(
        spec,
        `---
id: 002-missing
title: Missing section
status: draft
size: small
security: none
---

# Missing section

## Goal
Test missing section.

## Acceptance Criteria
- [ ] **AC-1:** Fails without Non-Goals.
`,
        "utf8"
      );
      const res = runNode("check_spec.mjs", [spec], dir);
      assert.equal(res.status, 1);
      assert.match(res.stdout + res.stderr, /Non-Goals/i);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails when security is relevant without a security constraint or AC", () => {
    const dir = makeTempDir("lean-sdd-spec-");
    try {
      const spec = path.join(dir, "003-sec.md");
      fs.writeFileSync(
        spec,
        `---
id: 003-sec
title: Update login banner
status: draft
size: medium
security: relevant
---

# Update login banner

## Goal
Change banner text.

## Acceptance Criteria
- [ ] **AC-1:** Renders new text.

## Non-Goals
- Nothing else.
`,
        "utf8"
      );
      const res = runNode("check_spec.mjs", [spec], dir);
      assert.equal(res.status, 1);
      assert.match(res.stdout + res.stderr, /security/i);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("enforces full sections for medium specs and supports dry-run archive", () => {
    const dir = makeTempDir("lean-sdd-spec-med-");
    try {
      const missing = path.join(dir, "004-med-incomplete.md");
      fs.writeFileSync(
        missing,
        `---
id: 004-med-incomplete
title: Medium incomplete
status: draft
size: medium
security: none
---

## Goal
Incomplete medium spec.

## Acceptance Criteria
- [ ] **AC-1:** Works.

## Non-Goals
- None.
`,
        "utf8"
      );
      const rFail = runNode("check_spec.mjs", [missing], dir);
      assert.equal(rFail.status, 1);
      assert.match(rFail.stdout, /Edge Cases & Constraints/i);
      assert.match(rFail.stdout, /Decisions/i);
      assert.match(rFail.stdout, /Verification/i);
      assert.match(rFail.stdout, /BDD criterion/i);

      const specsDir = path.join(dir, ".sdd", "specs");
      fs.mkdirSync(specsDir, { recursive: true });
      const doneSpec = path.join(specsDir, "005-med-done.md");
      fs.writeFileSync(
        doneSpec,
        `---
id: 005-med-done
title: Medium done
status: done
size: medium
security: none
---

## Goal
Complete medium spec.

## Acceptance Criteria
- [x] **AC-1:** Given valid input, when executed, then behavior is verified.

## Edge Cases & Constraints
- Empty input returns empty list.

## Non-Goals
- No API break.

## Decisions
- Keep existing contract.

## Verification
- npm test
`,
        "utf8"
      );
      const rArch = runNode("check_spec.mjs", [specsDir, "--archive", "--dry-run"], dir);
      assert.equal(rArch.status, 0, rArch.stdout + rArch.stderr);
      assert.match(rArch.stdout, /DRY-RUN ARCHIVE/);
      assert.equal(fs.existsSync(doneSpec), true);

      const badSize = path.join(dir, "006-bad-size.md");
      fs.writeFileSync(
        badSize,
        `---\nid: 006\ntitle: Bad size\nstatus: done\nsize: huge\nsecurity: relevant\n---\n\n## Goal\nBanner tweak.\n\n## Acceptance Criteria\n- [ ] **AC-1:** Done.\n\n## Non-Goals\n- No auth changes.\n`,
        "utf8"
      );
      const rBad = runNode("check_spec.mjs", [badSize], dir);
      assert.equal(rBad.status, 1);
      assert.match(rBad.stdout, /Invalid size/i);
      assert.match(rBad.stdout, /acceptance criteria are checked/i);
      assert.match(rBad.stdout, /security/i);

      const dupeAc = path.join(dir, "007-dupe-ac.md");
      fs.writeFileSync(
        dupeAc,
        `---\nid: 007\ntitle: Dupe\nstatus: draft\nsize: small\nsecurity: none\n---\n\n## Goal\nTest dupes.\n\n## Acceptance Criteria\n- [ ] **AC-1:** First.\n- [ ] **AC-1:** Second.\n\n## Non-Goals\n- None.\n`,
        "utf8"
      );
      const rDupe = runNode("check_spec.mjs", [dupeAc], dir);
      assert.equal(rDupe.status, 1);
      assert.match(rDupe.stdout, /Duplicate acceptance criteria/i);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects invalid budgets and ignores ACs outside Acceptance Criteria", () => {
    const dir = makeTempDir("lean-sdd-spec-budget-");
    try {
      const bad = path.join(dir, "008-bad-budget.md");
      fs.writeFileSync(
        bad,
        `---\nid: 008\ntitle: "Fix #42 display"\nstatus: draft\nsize: small\nbudget_lines: abc\nbudget_tokens: -10\nsecurity: none\n---\n\n## Goal\nFix #42.\n\n## Acceptance Criteria\nNone yet.\n\n## Non-Goals\n- [ ] **AC-1:** Not in AC section.\n`,
        "utf8"
      );
      const r = runNode("check_spec.mjs", [bad], dir);
      assert.equal(r.status, 1);
      assert.match(r.stdout, /Invalid budget_lines/i);
      assert.match(r.stdout, /Invalid budget_tokens/i);
      assert.match(r.stdout, /No numbered acceptance criteria/i);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("warns on token budget overflow and passes a valid large spec", () => {
    const dir = makeTempDir("lean-sdd-spec-large-");
    try {
      const over = path.join(dir, "009-over.md");
      fs.writeFileSync(
        over,
        `---\nid: 009\ntitle: Over budget\nstatus: draft\nsize: small\nbudget_tokens: 40\nsecurity: none\n---\n\n## Goal\n${"word ".repeat(60)}\n\n## Acceptance Criteria\n- [ ] **AC-1:** Works.\n\n## Non-Goals\n- None.\n`,
        "utf8"
      );
      const rOver = runNode("check_spec.mjs", [over], dir);
      assert.equal(rOver.status, 0, rOver.stdout + rOver.stderr);
      assert.match(rOver.stdout, /WARN:.*Doc token limit exceeded/i);

      const large = path.join(dir, "010-large.md");
      fs.writeFileSync(
        large,
        `---\nid: 010\ntitle: "Split #10 feature"\nstatus: draft\nsize: large\nsecurity: none\n---\n\n## Goal\nCoordinate slices.\n\n## Acceptance Criteria\n- [ ] **AC-1:** Given slice 1, when run, then it passes.\n\n## Edge Cases & Constraints\n- Rollback safe.\n\n## Non-Goals\n- No migration.\n\n## Decisions\n- Sequential.\n\n## Verification\n- npm test\n`,
        "utf8"
      );
      const rLarge = runNode("check_spec.mjs", [large], dir);
      assert.equal(rLarge.status, 0, rLarge.stdout + rLarge.stderr);

      const badAts = path.join(dir, "011-bad-ats.md");
      fs.writeFileSync(
        badAts,
        `---\nid: 011\ntitle: Bad ATS\nstatus: draft\nsize: small\nats: invalid\nreadiness: maybe\nsecurity: none\n---\n\n## Goal\nCheck ATS.\n\n## Acceptance Criteria\n- [ ] **AC-1:** Works.\n\n## Non-Goals\n- None.\n`,
        "utf8"
      );
      const rBadAts = runNode("check_spec.mjs", [badAts], dir);
      assert.equal(rBadAts.status, 1);
      assert.match(rBadAts.stdout, /Invalid ats/i);
      assert.match(rBadAts.stdout, /Invalid readiness/i);

      const underSized = path.join(dir, "012-undersized.md");
      fs.writeFileSync(
        underSized,
        `---\nid: 012\ntitle: Undersized\nstatus: implementing\nsize: small\nats: S1 C1 X1 A0 V1 R0 | 4 points\nreadiness: needs-clarification\nsecurity: none\n---\n\n## Goal\nWarn on mismatch.\n\n## Acceptance Criteria\n- [ ] **AC-1:** Works.\n\n## Non-Goals\n- None.\n`,
        "utf8"
      );
      const rUnder = runNode("check_spec.mjs", [underSized], dir);
      assert.equal(rUnder.status, 0, rUnder.stdout + rUnder.stderr);
      assert.match(rUnder.stdout, /ATS \(4\/12\) suggests at least 'medium'/i);
      assert.match(rUnder.stdout, /readiness is 'needs-clarification'/i);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("review_diff.mjs", () => {
  it("flags JS/TS sinks and passes when audited inline ignore has a reason", () => {
    const dir = makeTempDir("lean-sdd-review-");
    try {
      const bad = path.join(dir, "app.js");
      fs.writeFileSync(
        bad,
        [
          "execSync(userInput);",
          "el.innerHTML = raw;",
          "db.query(`SELECT * FROM users WHERE id = ${id}`);",
        ].join("\n"),
        "utf8"
      );
      const resFail = runNode("review_diff.mjs", ["--files", bad], dir);
      assert.equal(resFail.status, 1);
      assert.match(resFail.stdout, /SEC-JS-EXEC/);
      assert.match(resFail.stdout, /SEC-DOM-XSS/);
      assert.match(resFail.stdout, /SEC-SQL-CONCAT/);

      const ok = path.join(dir, "safe.js");
      fs.writeFileSync(
        ok,
        "// lean-sdd-ignore: SEC-JS-EXEC fixed internal command\nexecSync('git rev-parse HEAD');\n",
        "utf8"
      );
      const resOk = runNode("review_diff.mjs", ["--files", ok], dir);
      assert.equal(resOk.status, 0, resOk.stdout + resOk.stderr);
      assert.match(resOk.stdout, /ignored=1/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("scans untracked files in git repositories and fails closed on empty allowlist reason", () => {
    const dir = makeTempDir("lean-sdd-review-git-");
    try {
      spawnSync("git", ["init", "-q"], { cwd: dir });
      spawnSync("git", ["config", "user.email", "test@local"], { cwd: dir });
      spawnSync("git", ["config", "user.name", "Test"], { cwd: dir });
      fs.writeFileSync(path.join(dir, "README.md"), "init\n", "utf8");
      spawnSync("git", ["add", "-A"], { cwd: dir });
      spawnSync("git", ["commit", "-qm", "init"], { cwd: dir });

      fs.mkdirSync(path.join(dir, ".sdd"), { recursive: true });
      fs.writeFileSync(
        path.join(dir, ".sdd", "review-ignore.json"),
        JSON.stringify([{ rule: "SEC-SECRET", file: "leak.js", reason: "   " }]),
        "utf8"
      );
      fs.writeFileSync(path.join(dir, "leak.js"), 'const apiKey = "supersecretvalue12345";\n', "utf8");

      const res = runNode("review_diff.mjs", ["--root", dir], dir);
      assert.equal(res.status, 1);
      assert.match(res.stdout, /SEC-SECRET/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails closed on missing --files paths and ignores regex.exec()", () => {
    const dir = makeTempDir("lean-sdd-review-edge-");
    try {
      const rMiss = runNode("review_diff.mjs", ["--files", path.join(dir, "nope.js")], dir);
      assert.equal(rMiss.status, 2);
      assert.match(rMiss.stderr, /not found/i);

      const okRegex = path.join(dir, "matcher.js");
      fs.writeFileSync(okRegex, "const m = /foo/.exec(input);\n", "utf8");
      const rOk = runNode("review_diff.mjs", ["--files", okRegex], dir);
      assert.equal(rOk.status, 0, rOk.stdout + rOk.stderr);

      const secretFile = path.join(dir, "cfg.py");
      fs.writeFileSync(secretFile, 'token = "supersecretvalue987654"\nos.system("ls")\n', "utf8");
      const rSec = runNode("review_diff.mjs", ["--files", secretFile, "--json"], dir);
      assert.equal(rSec.status, 1);
      const parsed = JSON.parse(rSec.stdout);
      const secFinding = parsed.findings.find((f) => f.rule === "SEC-SECRET");
      assert.ok(secFinding, "expected SEC-SECRET finding");
      assert.equal(secFinding.snippet.includes("supersecretvalue987654"), false);
      assert.match(secFinding.snippet, /REDACTED/);
      assert.ok(parsed.findings.some((f) => f.rule === "SEC-EXEC"));

      const badIgnore = path.join(dir, "bad-ignore.json");
      fs.writeFileSync(badIgnore, "{ not valid json", "utf8");
      const rBad = runNode("review_diff.mjs", ["--files", okRegex, "--ignore-file", badIgnore], dir);
      assert.equal(rBad.status, 2);

      // Deleted sensitive file must still warn under --fail-on all.
      const gitDir = makeTempDir("lean-sdd-review-del-");
      try {
        spawnSync("git", ["init", "-q"], { cwd: gitDir });
        spawnSync("git", ["config", "user.email", "test@local"], { cwd: gitDir });
        spawnSync("git", ["config", "user.name", "Test"], { cwd: gitDir });
        fs.mkdirSync(path.join(gitDir, "migrations"), { recursive: true });
        fs.writeFileSync(path.join(gitDir, "migrations", "001.sql"), "SELECT 1;\n", "utf8");
        spawnSync("git", ["add", "-A"], { cwd: gitDir });
        spawnSync("git", ["commit", "-qm", "init"], { cwd: gitDir });
        fs.unlinkSync(path.join(gitDir, "migrations", "001.sql"));
        const rDel = runNode("review_diff.mjs", ["--root", gitDir], gitDir);
        assert.equal(rDel.status, 1);
        assert.match(rDel.stdout, /SENSITIVE-PATH/);
        fs.writeFileSync(path.join(gitDir, "migrations", "001.sql"), "SELECT 1;\n", "utf8");

        // Unchanged context line with a sink must not fail; unchanged inline ignore must protect next added line.
        fs.writeFileSync(
          path.join(gitDir, "ctx.js"),
          "// lean-sdd-ignore: SEC-JS-EXEC static command\nexecSync('echo ok');\nconst old = eval('1');\n",
          "utf8"
        );
        spawnSync("git", ["add", "-A"], { cwd: gitDir });
        spawnSync("git", ["commit", "-qm", "ctx"], { cwd: gitDir });
        fs.writeFileSync(
          path.join(gitDir, "ctx.js"),
          "// lean-sdd-ignore: SEC-JS-EXEC static command\nexecSync('echo updated');\nconst old = eval('1');\n",
          "utf8"
        );
        const rCtx = runNode("review_diff.mjs", ["--root", gitDir], gitDir);
        assert.equal(rCtx.status, 0, rCtx.stdout + rCtx.stderr);
        assert.match(rCtx.stdout, /ignored=1/);
      } finally {
        fs.rmSync(gitDir, { recursive: true, force: true });
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("handoff.mjs", () => {
  it("writes blockers, shows snapshot, and clears cleanly", () => {
    const dir = makeTempDir("lean-sdd-handoff-");
    try {
      const spec = path.join(dir, "spec.md");
      fs.writeFileSync(
        spec,
        `---
id: 001-demo
title: Demo
status: partial
size: small
security: none
---

## Acceptance Criteria
- [x] **AC-1:** Done item.
- [ ] **AC-2:** Pending item.
`,
        "utf8"
      );
      const w = runNode(
        "handoff.mjs",
        ["write", "--root", dir, "--spec", spec, "--next", "Fix AC-2", "--blockers", "Waiting on API key"],
        dir
      );
      assert.equal(w.status, 0, w.stderr);

      const s = runNode("handoff.mjs", ["show", "--root", dir], dir);
      assert.equal(s.status, 0);
      assert.match(s.stdout, /Blockers:\*\* Waiting on API key/);
      assert.match(s.stdout, /AC-1/);
      assert.match(s.stdout, /AC-2/);

      const c = runNode("handoff.mjs", ["clear", "--root", dir], dir);
      assert.equal(c.status, 0);
      assert.match(c.stdout, /CLEARED/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("learn.mjs", () => {
  it("adds, selects scoped lessons, and runs dry-run compaction", () => {
    const dir = makeTempDir("lean-sdd-learn-");
    try {
      const add = runNode(
        "learn.mjs",
        [
          "add",
          "--root", dir,
          "--type", "lesson",
          "--title", "Validate empty CSV",
          "--statement", "Include header-only CSV test case.",
          "--evidence", "001-csv",
          "--paths", "src/export/*",
          "--stages", "verify",
        ],
        dir
      );
      assert.equal(add.status, 0, add.stderr);

      const sel = runNode(
        "learn.mjs",
        ["select", "--root", dir, "--stage", "verify", "--paths", "src/export/csv.js", "--max", "5"],
        dir
      );
      assert.equal(sel.status, 0, sel.stderr);
      assert.match(sel.stdout, /Include header-only CSV test case/);

      const cmp = runNode("learn.mjs", ["compact", "--root", dir, "--dry-run"], dir);
      assert.equal(cmp.status, 0, cmp.stderr);

      assert.equal(runNode("learn.mjs", ["bump", "L-001", "--root", dir, "--evidence", "002-csv"], dir).status, 0);
      assert.equal(runNode("learn.mjs", ["bump", "L-001", "--root", dir, "--evidence", "003-csv"], dir).status, 0);
      const cand = runNode("learn.mjs", ["candidates", "--root", dir], dir);
      assert.equal(cand.status, 0, cand.stderr);
      assert.match(cand.stdout, /L-001/);

      // Similar lesson in another stage merges and preserves both stages.
      assert.equal(
        runNode(
          "learn.mjs",
          [
            "add",
            "--root", dir,
            "--type", "lesson",
            "--title", "Validate empty CSV",
            "--statement", "Include header-only CSV test case.",
            "--evidence", "004-csv",
            "--paths", "src/export/*",
            "--stages", "implement",
          ],
          dir
        ).status,
        0
      );
      assert.equal(runNode("learn.mjs", ["compact", "--root", dir], dir).status, 0);
      const selImpl = runNode(
        "learn.mjs",
        ["select", "--root", dir, "--stage", "implement", "--paths", "src/export/csv.js"],
        dir
      );
      assert.equal(selImpl.status, 0, selImpl.stderr);
      assert.match(selImpl.stdout, /Include header-only CSV test case/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("preserves scopes on manual merge and supports retire, promote, status, and eviction", () => {
    const dir = makeTempDir("lean-sdd-learn-ops-");
    try {
      assert.equal(runNode("learn.mjs", ["add", "--root", dir, "--title", "Rule A", "--statement", "Check null input.", "--evidence", "s1", "--paths", "src/a/*", "--stages", "implement"], dir).status, 0);
      assert.equal(runNode("learn.mjs", ["add", "--root", dir, "--title", "Rule B", "--statement", "Check empty input.", "--evidence", "s2", "--paths", "src/b/*", "--stages", "review"], dir).status, 0);
      assert.equal(runNode("learn.mjs", ["add", "--root", dir, "--title", "Rule C", "--statement", "Old note.", "--evidence", "s3"], dir).status, 0);

      assert.equal(runNode("learn.mjs", ["merge", "L-002", "--into", "L-001", "--root", dir], dir).status, 0);
      const selRev = runNode("learn.mjs", ["select", "--root", dir, "--stage", "review", "--paths", "src/b/x.js"], dir);
      assert.equal(selRev.status, 0);
      assert.match(selRev.stdout, /L-001/);

      assert.equal(runNode("learn.mjs", ["promote", "L-001", "--root", dir, "--ref", "constitution.md"], dir).status, 0);
      assert.equal(runNode("learn.mjs", ["retire", "L-003", "--root", dir, "--reason", "obsolete"], dir).status, 0);

      const st = runNode("learn.mjs", ["status", "--root", dir, "--json"], dir);
      assert.equal(st.status, 0);
      const sj = JSON.parse(st.stdout);
      assert.equal(sj.active, 0);
      assert.equal(sj.promoted, 1);
      assert.equal(sj.retired, 2);

      // Over-budget eviction during compact.
      assert.equal(runNode("learn.mjs", ["add", "--root", dir, "--title", "E1", "--statement", "First extra lesson.", "--evidence", "e1"], dir).status, 0);
      assert.equal(runNode("learn.mjs", ["add", "--root", dir, "--title", "E2", "--statement", "Second extra lesson.", "--evidence", "e2"], dir).status, 0);
      const cmp = runNode("learn.mjs", ["compact", "--root", dir, "--max-active", "1", "--json"], dir);
      assert.equal(cmp.status, 0);
      assert.equal(JSON.parse(cmp.stdout).active_after, 1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("select_model.mjs", () => {
  it("prefers concrete balanced models over auto and supports inherit fallback", () => {
    const dir = makeTempDir("lean-sdd-model-");
    try {
      const r1 = runNode(
        "select_model.mjs",
        ["--phase", "implement", "--size", "medium", "--models", "auto,haiku,sonnet,opus", "--json"],
        dir
      );
      assert.equal(r1.status, 0, r1.stderr);
      const j1 = JSON.parse(r1.stdout);
      assert.equal(j1.selected, "sonnet");

      const r2 = runNode("select_model.mjs", ["--phase", "implement", "--size", "medium", "--json"], dir);
      assert.equal(r2.status, 0, r2.stderr);
      const j2 = JSON.parse(r2.stdout);
      assert.equal(j2.mode, "inherit");

      const r3 = runNode(
        "select_model.mjs",
        ["--phase", "implement", "--size", "medium", "--no-auto", "--models", "auto", "--json"],
        dir
      );
      assert.equal(r3.status, 0, r3.stderr);
      const j3 = JSON.parse(r3.stdout);
      assert.equal(j3.mode, "inherit");
      assert.deepEqual(j3.filtered_out, ["auto"]);

      const r4 = runNode(
        "select_model.mjs",
        ["--phase", "implement", "--size", "medium", "--escalate", "--models", "sonnet,opus", "--json"],
        dir
      );
      assert.equal(r4.status, 0, r4.stderr);
      const j4 = JSON.parse(r4.stdout);
      assert.equal(j4.selected, "opus");

      const r5 = runNode(
        "select_model.mjs",
        ["--phase", "implement", "--size", "small", "--probe-cmd", `${process.execPath} -e "console.log('haiku,sonnet')"`, "--json"],
        dir
      );
      assert.equal(r5.status, 0, r5.stderr);
      const j5 = JSON.parse(r5.stdout);
      assert.equal(j5.selected, "sonnet");

      const pricingFile = path.join(dir, "pricing.json");
      fs.writeFileSync(
        pricingFile,
        JSON.stringify({ "model-a": { tier: 2, input_per_1m: 10, output_per_1m: 30 }, "model-b": { tier: 2, input_per_1m: 1, output_per_1m: 3 } }),
        "utf8"
      );
      const r6 = runNode(
        "select_model.mjs",
        ["--phase", "implement", "--size", "medium", "--models", "model-a,model-b", "--pricing-file", pricingFile, "--json"],
        dir
      );
      assert.equal(r6.status, 0, r6.stderr);
      assert.equal(JSON.parse(r6.stdout).selected, "model-b");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("applies tool preferences for kiro and copilot when candidates are present", () => {
    const dir = makeTempDir("lean-sdd-model-tool-");
    try {
      const rKiro = runNode(
        "select_model.mjs",
        ["--tool", "kiro", "--phase", "implement", "--size", "medium", "--models", "sonnet,auto", "--json"],
        dir
      );
      assert.equal(rKiro.status, 0, rKiro.stderr);
      assert.equal(JSON.parse(rKiro.stdout).selected, "auto");

      const rCopilot = runNode(
        "select_model.mjs",
        ["--tool", "copilot", "--phase", "implement", "--size", "medium", "--models", "auto,gpt-6-luna,gpt-6.2-sol", "--json"],
        dir
      );
      assert.equal(rCopilot.status, 0, rCopilot.stderr);
      assert.equal(JSON.parse(rCopilot.stdout).selected, "gpt-6.2-sol");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("init_constitution.mjs", () => {
  it("detects stack, generates constitution when missing, and preserves existing file", () => {
    const dir = makeTempDir("lean-sdd-const-");
    try {
      fs.writeFileSync(
        path.join(dir, "package.json"),
        JSON.stringify({ name: "demo", engines: { node: ">=20" }, scripts: { test: "node --test", build: "tsc" } }),
        "utf8"
      );
      fs.mkdirSync(path.join(dir, "src"), { recursive: true });
      fs.mkdirSync(path.join(dir, "test"), { recursive: true });

      const rDry = runNode("init_constitution.mjs", ["--root", dir, "--dry-run", "--json"], dir);
      assert.equal(rDry.status, 0, rDry.stderr);
      const dry = JSON.parse(rDry.stdout);
      assert.equal(dry.action, "dry-run");
      assert.equal(fs.existsSync(path.join(dir, ".sdd", "constitution.md")), false);
      assert.ok(dry.detected.commands.includes("npm test"));
      assert.ok(dry.detected.commands.includes("npm run build"));

      const rCreate = runNode("init_constitution.mjs", ["--root", dir], dir);
      assert.equal(rCreate.status, 0, rCreate.stderr);
      assert.match(rCreate.stdout, /\[CREATED\]/);
      const content = fs.readFileSync(path.join(dir, ".sdd", "constitution.md"), "utf8");
      assert.match(content, /TypeScript \/ Node\.js \(>=20\)|JavaScript \/ Node\.js \(>=20\)/);
      assert.match(content, /`src\/` — source code/);

      fs.appendFileSync(path.join(dir, ".sdd", "constitution.md"), "\n- Custom rule.\n", "utf8");
      const rExists = runNode("init_constitution.mjs", ["--root", dir], dir);
      assert.equal(rExists.status, 0, rExists.stderr);
      assert.match(rExists.stdout, /\[EXISTS\]/);
      assert.match(fs.readFileSync(path.join(dir, ".sdd", "constitution.md"), "utf8"), /Custom rule\./);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("detects frameworks across Rust, Python, JS/TS, .NET, Go, and Flutter", () => {
    const dir = makeTempDir("lean-sdd-const-fw-");
    try {
      fs.writeFileSync(path.join(dir, "Cargo.toml"), '[dependencies]\naxum = "0.7"\ntokio = "1"\n', "utf8");
      fs.writeFileSync(path.join(dir, "pyproject.toml"), '[project]\ndependencies = ["fastapi", "pytest"]\n', "utf8");
      fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ dependencies: { next: "15", react: "19" }, devDependencies: { typescript: "5" } }), "utf8");
      fs.writeFileSync(path.join(dir, "Api.csproj"), '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>', "utf8");
      fs.writeFileSync(path.join(dir, "go.mod"), "module demo\nrequire github.com/gin-gonic/gin v1.10.0\n", "utf8");
      fs.writeFileSync(path.join(dir, "pubspec.yaml"), "name: demo\ndependencies:\n  flutter:\n    sdk: flutter\n", "utf8");

      const r = runNode("init_constitution.mjs", ["--root", dir, "--dry-run", "--json"], dir);
      assert.equal(r.status, 0, r.stderr);
      const { detected } = JSON.parse(r.stdout);
      assert.ok(detected.stacks.includes("Rust"));
      assert.ok(detected.stacks.includes("Python"));
      assert.ok(detected.stacks.includes(".NET / C#"));
      assert.ok(detected.stacks.includes("Go"));
      assert.ok(detected.stacks.includes("Dart (Flutter)"));
      for (const fw of ["Axum", "Tokio", "FastAPI", "Next.js", "React", "ASP.NET Core", "Gin", "Flutter"]) {
        assert.ok(detected.frameworks.includes(fw), `missing framework ${fw}`);
      }
      assert.ok(detected.commands.includes("cargo test"));
      assert.ok(detected.commands.includes("cargo build"));
      assert.ok(detected.commands.includes("pytest"));
      assert.ok(detected.commands.includes("flutter test"));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
