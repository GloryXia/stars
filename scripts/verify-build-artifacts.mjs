import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

function assertExists(relPath) {
  const full = resolve(root, relPath);
  if (!existsSync(full)) {
    throw new Error(`Missing required build artifact: ${relPath}`);
  }
  return full;
}

function collectFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

// 1. Verify public web client bundle exists and contains zero leaked admin routes/tokens
const gameIndex = assertExists('apps/web-client/dist/index.html');
assertExists('apps/web-client/dist/replay/index.html');
const gameDistFiles = collectFiles(resolve(root, 'apps/web-client/dist'));
const gameIndexHtml = readFileSync(gameIndex, 'utf8');
if (gameIndexHtml.includes('/admin/') || gameIndexHtml.includes('GameplayAdmin')) {
  throw new Error('Security boundary violation: public dist/index.html references admin entrypoint');
}
for (const file of gameDistFiles) {
  if (file.endsWith('.html') && file.includes('/admin/')) {
    throw new Error(`Security boundary violation: admin HTML emitted inside public dist: ${file}`);
  }
}

// 2. Verify isolated admin console bundle exists
const adminIndex = assertExists('apps/web-client/dist-admin/index.html');
const adminFiles = collectFiles(resolve(root, 'apps/web-client/dist-admin'));
if (statSync(adminIndex).size === 0 || adminFiles.length < 2) {
  throw new Error('Isolated admin build (dist-admin/) appears incomplete');
}

// 3. Verify exported M1 deterministic fixtures & simulation artifacts are valid JSON
for (const fixture of ['catalog.json', 'success.json', 'no-ack.json']) {
  const p = assertExists(`apps/web-client/public/fixtures/${fixture}`);
  const parsed = JSON.parse(readFileSync(p, 'utf8'));
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(`Invalid exported web fixture JSON: ${fixture}`);
  }
}
for (const m1Artifact of ['catalog.json', 'success.json', 'no-ack.json', 'unavailable.json']) {
  const p = assertExists(`artifacts/m1/${m1Artifact}`);
  JSON.parse(readFileSync(p, 'utf8'));
}

// 4. Verify standalone static website entrypoints
assertExists('website/index.html');
assertExists('website/play/index.html');

console.log(
  `[verify-artifacts] OK — public dist (${gameDistFiles.length} files), isolated dist-admin (${adminFiles.length} files), M1 fixtures & website verified.`,
);
