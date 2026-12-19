import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'ksc-lib-tests-'));
const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');
const files = ['permissions', 'timezone', 'campaign-utils', 'season-rules', 'slackAuth', 'integrations', 'shopifyAdmin', 'env-status', 'seed-data', 'types']
  .map((name) => path.join(root, 'src', 'lib', `${name}.ts`));

const run = (command, args, env = process.env) => {
  const result = spawnSync(command, args, { cwd: root, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  return result.status ?? 1;
};

try {
  const compileStatus = run(process.execPath, [
    tsc,
    ...files,
    '--outDir', out,
    '--module', 'commonjs',
    '--target', 'ES2022',
    '--moduleResolution', 'node',
    '--esModuleInterop',
    '--skipLibCheck',
    '--sourceMap', 'false',
    '--declaration', 'false',
  ]);
  if (compileStatus !== 0) process.exitCode = compileStatus;
  else {
    process.exitCode = run(process.execPath, [
      '--test', path.join(root, 'tests', 'lib-boundaries.test.cjs'),
    ], { ...process.env, KSC_TEST_LIB_DIR: out });
  }
} finally {
  fs.rmSync(out, { recursive: true, force: true });
}
