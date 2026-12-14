import { chmodSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const gitDir = resolve(root, '.git');
const hooksDir = resolve(root, '.githooks');

if (!existsSync(gitDir) || !existsSync(hooksDir)) {
  process.exit(0);
}

for (const hook of ['pre-commit', 'pre-push']) {
  const hookPath = resolve(hooksDir, hook);
  if (existsSync(hookPath)) {
    chmodSync(hookPath, 0o755);
  }
}

try {
  execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: root, stdio: 'ignore' });
  console.log('[hooks] Configured git core.hooksPath -> .githooks');
} catch {
  // Ignore in environments where git binary or config is read-only.
}
