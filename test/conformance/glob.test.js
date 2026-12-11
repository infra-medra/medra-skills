// medra-flow's glob matcher against picomatch (the one flow uses, found next to MEDRA_FLOW_BIN), on
// the patterns medra meets: testing.paths, capability **Paths:**, learning scopes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import picomatchOurs from '../../catalog-skills/medra-flow/scripts/lib/glob.js';
import { FLOW_BIN, skipReason } from './fixtures.js';

const modDir = FLOW_BIN ? path.resolve(FLOW_BIN, '..', '..', 'node_modules', 'picomatch') : null;
const skip = skipReason || (fs.existsSync(modDir ?? '') ? false : `picomatch not found at ${modDir}`);
const oracle = skip ? null : createRequire(import.meta.url)(modDir);

const PATTERNS = ['test/**', '**/*.test.*', '**/*_test.*', 'tests/**', 'src/auth/**', 'src/**/*.js', '*.md', 'docs/*/spec.md', 'src/{a,b}/*.ts',
  'lib/?.js', 'pkg/[ab]*.go', '**/__tests__/**', 'src/**', '**'];
const PATHS = ['test/a.js', 'test/sub/b.js', 'a.test.js', 'src/x.test.ts', 'src/deep/y_test.go', 'tests/z.py', 'src/auth/reset.js', 'src/auth/deep/x.js',
  'src/a/b.ts', 'src/c/b.ts', 'lib/x.js', 'lib/xy.js', 'pkg/a1.go', 'pkg/c1.go', 'README.md', 'docs/core/spec.md', 'docs/core/x/spec.md',
  'src/__tests__/q.js', '.github/w.test.yml', 'test/.hidden.js', 'src/.env.test.js', 'x/.cache/a.test.js', 'src', 'test'];

for (const dot of [false, true]) {
  test(`glob matches like picomatch (dot: ${dot})`, { skip }, () => {
    for (const p of PATTERNS) {
      const a = picomatchOurs(p, { dot });
      const b = oracle(p, { dot });
      for (const f of PATHS) assert.equal(a(f), b(f), `${p} vs ${f} (dot: ${dot})`);
    }
  });
}
