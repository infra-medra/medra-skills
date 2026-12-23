#!/usr/bin/env node
/**
 * Detect whether `.sdd/constitution.md` exists and generate a concise starter
 * from repository manifests (20+ languages & major frameworks, zero LLM tokens, Node >= 20).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const IGNORE_DIRS = new Set([
  ".git", ".sdd", ".claude", ".copilot", ".kiro", ".codex", ".agents", ".gemini",
  "node_modules", "dist", "build", "out", "bin", "obj", "__pycache__", ".venv", "venv", "target",
]);

const KNOWN_DIR_PURPOSES = {
  src: "source code",
  lib: "shared library code",
  app: "application code",
  apps: "application packages",
  packages: "workspace packages",
  test: "tests",
  tests: "tests",
  spec: "tests/specs",
  scripts: "utility/automation scripts",
  docs: "documentation",
  evals: "evaluation suites",
};

function readTextSafe(filePath) {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

const INSTRUCTION_FILES = ["CLAUDE.md", "AGENTS.md", "GEMINI.md", ".github/copilot-instructions.md", ".claude/rules", ".cursor/rules", ".kiro/steering"];

function detectPackageManager(root, pkg) {
  const declared = String(pkg.packageManager ?? "").match(/^(npm|pnpm|yarn|bun)@/)?.[1];
  if (declared) return declared;
  const locks = [["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"], ["bun.lock", "bun"], ["bun.lockb", "bun"]];
  return locks.find(([file]) => fs.existsSync(path.join(root, file)))?.[1] ?? "npm";
}

function hasAny(deps, names) {
  return names.some((n) => n in deps);
}

function matchDeps(text, rules) {
  const out = [];
  for (const [label, re] of rules) {
    if (re.test(text)) out.push(label);
  }
  return out;
}

export function detectProjectInfo(root) {
  const entries = fs.existsSync(root) ? fs.readdirSync(root, { withFileTypes: true }) : [];
  const fileNames = new Set(entries.filter((e) => e.isFile()).map((e) => e.name));
  const filesArr = [...fileNames];
  const dirNames = entries
    .filter((e) => e.isDirectory() && !IGNORE_DIRS.has(e.name) && !e.name.startsWith("."))
    .map((e) => e.name)
    .sort();

  const stacks = [];
  const frameworks = [];
  const commands = [];

  // 1-2. JavaScript / TypeScript / Node.js
  if (fileNames.has("package.json")) {
    const pkg = readJsonSafe(path.join(root, "package.json")) ?? {};
    const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}), ...(pkg.peerDependencies ?? {}) };
    const isTs = fileNames.has("tsconfig.json") || "typescript" in deps;
    const nodeVer = pkg.engines?.node ? ` (${pkg.engines.node})` : "";
    stacks.push(isTs ? `TypeScript / Node.js${nodeVer}` : `JavaScript / Node.js${nodeVer}`);

    const jsFrameworks = [
      ["Next.js", ["next"]],
      ["React", ["react"]],
      ["React Native", ["react-native"]],
      ["Expo", ["expo"]],
      ["Angular", ["@angular/core"]],
      ["Nuxt", ["nuxt"]],
      ["Vue", ["vue"]],
      ["SvelteKit", ["@sveltejs/kit"]],
      ["Svelte", ["svelte"]],
      ["NestJS", ["@nestjs/core"]],
      ["Express", ["express"]],
      ["Fastify", ["fastify"]],
      ["Remix", ["@remix-run/react"]],
      ["Astro", ["astro"]],
      ["Electron", ["electron"]],
      ["Prisma", ["prisma", "@prisma/client"]],
    ];
    for (const [name, pkgs] of jsFrameworks) {
      if (hasAny(deps, pkgs)) frameworks.push(name);
    }

    const scripts = pkg.scripts ?? {};
    const pm = detectPackageManager(root, pkg);
    // `npm init` writes a test script that only fails; it is not a test command.
    const hasTest = scripts.test && !/no test specified/.test(scripts.test);
    if (hasTest) commands.push(pm === "bun" ? "bun run test" : `${pm} test`);
    if (scripts.build) commands.push(`${pm} run build`);
    if (scripts.lint) commands.push(`${pm} run lint`);
    if (!hasTest && isTs) commands.push(`${{ npm: "npx", bun: "bunx" }[pm] ?? `${pm} exec`} tsc --noEmit`);
  }

  // 3. Python
  if (fileNames.has("pyproject.toml") || fileNames.has("requirements.txt") || fileNames.has("setup.py") || fileNames.has("Pipfile")) {
    stacks.push("Python");
    const pyText = ["pyproject.toml", "requirements.txt", "setup.py", "Pipfile"]
      .filter((f) => fileNames.has(f))
      .map((f) => readTextSafe(path.join(root, f)))
      .join("\n");
    frameworks.push(...matchDeps(pyText, [
      ["Django", /\bdjango\b/i],
      ["FastAPI", /\bfastapi\b/i],
      ["Flask", /\bflask\b/i],
      ["SQLAlchemy", /\bsqlalchemy\b/i],
      ["PyTorch", /\btorch\b/i],
      ["TensorFlow", /\btensorflow\b/i],
      ["LangChain", /\blangchain\b/i],
    ]));
    commands.push(fileNames.has("pytest.ini") || /\bpytest\b/i.test(pyText) ? "pytest" : "python3 -m unittest");
  }

  // 4. C# / .NET
  const csprojs = filesArr.filter((n) => /\.csproj$/i.test(n));
  if (csprojs.length || filesArr.some((n) => /\.(sln|slnx)$/i.test(n))) {
    stacks.push(".NET / C#");
    const csText = csprojs.map((f) => readTextSafe(path.join(root, f))).join("\n");
    frameworks.push(...matchDeps(csText, [
      ["ASP.NET Core", /Microsoft\.NET\.Sdk\.Web|Microsoft\.AspNetCore/i],
      ["Blazor", /Microsoft\.AspNetCore\.Components|Blazor/i],
      ["MAUI", /UseMaui|Microsoft\.Maui/i],
      ["EF Core", /Microsoft\.EntityFrameworkCore/i],
    ]));
    commands.push("dotnet build", "dotnet test");
  }

  // 5-6. Java / Kotlin (Maven / Gradle)
  if (fileNames.has("pom.xml")) {
    const pomText = readTextSafe(path.join(root, "pom.xml"));
    stacks.push(/\bkotlin/i.test(pomText) ? "Kotlin / Java (Maven)" : "Java (Maven)");
    frameworks.push(...matchDeps(pomText, [
      ["Spring Boot", /spring-boot/i],
      ["Quarkus", /\bquarkus\b/i],
      ["Micronaut", /\bmicronaut\b/i],
    ]));
    commands.push("mvn test");
  } else if (fileNames.has("build.gradle") || fileNames.has("build.gradle.kts")) {
    const gf = fileNames.has("build.gradle.kts") ? "build.gradle.kts" : "build.gradle";
    const gText = readTextSafe(path.join(root, gf));
    stacks.push(gf.endsWith(".kts") || /kotlin/i.test(gText) ? "Kotlin / Java (Gradle)" : "Java (Gradle)");
    frameworks.push(...matchDeps(gText, [
      ["Spring Boot", /spring-boot/i],
      ["Quarkus", /\bquarkus\b/i],
      ["Micronaut", /\bmicronaut\b/i],
      ["Android", /com\.android\.application/i],
    ]));
    commands.push("./gradlew test");
  }

  // 7. Go
  if (fileNames.has("go.mod")) {
    stacks.push("Go");
    const goText = readTextSafe(path.join(root, "go.mod"));
    frameworks.push(...matchDeps(goText, [
      ["Gin", /gin-gonic\/gin/i],
      ["Echo", /labstack\/echo/i],
      ["Fiber", /gofiber\/fiber/i],
      ["Chi", /go-chi\/chi/i],
    ]));
    commands.push("go test ./...");
  }

  // 8. Rust
  if (fileNames.has("Cargo.toml")) {
    stacks.push("Rust");
    const cargoText = readTextSafe(path.join(root, "Cargo.toml"));
    frameworks.push(...matchDeps(cargoText, [
      ["Axum", /\baxum\b/i],
      ["Actix-web", /\bactix-web\b/i],
      ["Rocket", /\brocket\b/i],
      ["Tokio", /\btokio\b/i],
    ]));
    commands.push("cargo build", "cargo test");
  }

  // 9. PHP
  if (fileNames.has("composer.json")) {
    stacks.push("PHP");
    const phpText = readTextSafe(path.join(root, "composer.json"));
    frameworks.push(...matchDeps(phpText, [
      ["Laravel", /laravel\/framework/i],
      ["Symfony", /symfony\/framework-bundle/i],
    ]));
    commands.push(/laravel\/framework/i.test(phpText) ? "php artisan test" : "composer test");
  }

  // 10. Ruby
  if (fileNames.has("Gemfile")) {
    stacks.push("Ruby");
    const gemText = readTextSafe(path.join(root, "Gemfile"));
    frameworks.push(...matchDeps(gemText, [
      ["Rails", /['"]rails['"]/i],
      ["Sinatra", /['"]sinatra['"]/i],
    ]));
    commands.push(/['"]rspec['"]/i.test(gemText) ? "bundle exec rspec" : "bundle exec rake test");
  }

  // 11. Swift
  if (fileNames.has("Package.swift")) {
    stacks.push("Swift");
    commands.push("swift build", "swift test");
  }

  // 12. Dart / Flutter
  if (fileNames.has("pubspec.yaml")) {
    const pubText = readTextSafe(path.join(root, "pubspec.yaml"));
    const isFlutter = /\bflutter\s*:/i.test(pubText);
    stacks.push(isFlutter ? "Dart (Flutter)" : "Dart");
    if (isFlutter) frameworks.push("Flutter");
    commands.push(isFlutter ? "flutter test" : "dart test");
  }

  // 13. C / C++
  if (fileNames.has("CMakeLists.txt") || fileNames.has("meson.build") || fileNames.has("vcpkg.json")) {
    stacks.push("C/C++");
    commands.push(fileNames.has("CMakeLists.txt") ? "ctest" : "meson test");
  }

  // 14. Elixir
  if (fileNames.has("mix.exs")) {
    stacks.push("Elixir");
    const mixText = readTextSafe(path.join(root, "mix.exs"));
    if (/\bphoenix\b/i.test(mixText)) frameworks.push("Phoenix");
    commands.push("mix test");
  }

  // 15. Scala
  if (fileNames.has("build.sbt")) {
    stacks.push("Scala");
    commands.push("sbt test");
  }

  // 16. Clojure
  if (fileNames.has("project.clj") || fileNames.has("deps.edn")) {
    stacks.push("Clojure");
    commands.push(fileNames.has("project.clj") ? "lein test" : "clojure -M:test");
  }

  // 17. Zig
  if (fileNames.has("build.zig")) {
    stacks.push("Zig");
    commands.push("zig build test");
  }

  // 18. R
  if (fileNames.has("DESCRIPTION") || fileNames.has("renv.lock")) {
    stacks.push("R");
    commands.push("Rscript -e 'testthat::test_local()'");
  }

  // 19. Haskell
  if (fileNames.has("stack.yaml") || filesArr.some((n) => /\.cabal$/i.test(n))) {
    stacks.push("Haskell");
    commands.push(fileNames.has("stack.yaml") ? "stack test" : "cabal test");
  }

  // 20. Terraform / HCL
  if (filesArr.some((n) => /\.tf$/i.test(n))) {
    stacks.push("Terraform / HCL");
    commands.push("terraform validate");
  }

  // 21. SQL / dbt
  if (fileNames.has("dbt_project.yml")) {
    stacks.push("SQL (dbt)");
    frameworks.push("dbt");
    commands.push("dbt test");
  }

  // 22. Lua
  if (filesArr.some((n) => /\.rockspec$/i.test(n))) {
    stacks.push("Lua");
    commands.push("busted");
  }

  const keyDirs = dirNames
    .filter((d) => d in KNOWN_DIR_PURPOSES)
    .slice(0, 6)
    .map((d) => `\`${d}/\` — ${KNOWN_DIR_PURPOSES[d]}`);

  return {
    stacks: stacks.length ? [...new Set(stacks)] : ["Unknown (edit manually)"],
    frameworks: [...new Set(frameworks)],
    commands: [...new Set(commands)],
    keyDirs,
    instructionFiles: INSTRUCTION_FILES.filter((f) => fs.existsSync(path.join(root, f))),
  };
}

export function renderConstitution(info) {
  const stackLine = info.stacks.join(" · ");
  const fwLine = info.frameworks?.length ? `- Frameworks: ${info.frameworks.join(" · ")}` : null;
  const cmdLine = info.commands.length ? info.commands.map((c) => `\`${c}\``).join(" · ") : "`<add test/build cmd>`";
  const dirLines = info.keyDirs.length
    ? info.keyDirs.map((d) => `- ${d}`)
    : ["- `<dir>/` — purpose"];

  return [
    "# Project Constitution",
    "",
    "Facts detected from repository manifests, plus rules the user approved. Keep <= 80 lines.",
    "",
    "## Stack & Structure",
    "",
    `- Language / runtime: ${stackLine}`,
    ...(fwLine ? [fwLine] : []),
    `- Test / build commands (detected, not run): ${cmdLine}`,
    ...dirLines,
    "",
    ...(info.instructionFiles?.length
      ? ["## Project Instructions", "", "These files take precedence over this one, commands included:", "", ...info.instructionFiles.map((f) => `- \`${f}\``), ""]
      : []),
    "## Approved Rules",
    "",
    "None yet. Add a rule only after the user approves it.",
    "",
  ].join("\n");
}

function parseArgs(argv) {
  const args = { root: process.cwd(), file: null, force: false, dryRun: false, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--root") args.root = argv[++i];
    else if (a === "--file") args.file = argv[++i];
    else if (a === "--force") args.force = true;
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--json") args.json = true;
    else if (a === "-h" || a === "--help") {
      console.log("Usage: init_constitution.mjs [--root <dir>] [--file <path>] [--force] [--dry-run] [--json]");
      process.exit(0);
    }
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const target = args.file ?? path.join(args.root, ".sdd", "constitution.md");
  const exists = fs.existsSync(target);

  if (exists && !args.force) {
    const payload = { action: "exists", file: target, created: false };
    if (args.json) console.log(JSON.stringify(payload, null, 2));
    else console.log(`[EXISTS] ${target}`);
    process.exit(0);
  }

  const info = detectProjectInfo(args.root);
  const content = renderConstitution(info);

  if (!args.dryRun) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, "utf8");
  }

  const payload = {
    action: args.dryRun ? "dry-run" : (exists ? "overwritten" : "created"),
    file: target,
    created: !args.dryRun,
    detected: info,
  };
  if (args.json) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    const badge = args.dryRun ? "DRY-RUN" : (exists ? "OVERWROTE" : "CREATED");
    const fwPart = info.frameworks.length ? ` | frameworks=${info.frameworks.join(", ")}` : "";
    console.log(`[${badge}] ${target} | stack=${info.stacks.join(", ")}${fwPart} | cmds=${info.commands.join(", ") || "none"}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
