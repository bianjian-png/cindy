#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolvePnpmInvocation, usablePnpmExecPath } from './shared/pnpm-invocation.mjs';
import { buildIsolatedDevEnvironment, prepareIsolatedDevLayout } from './dev-isolated-core.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function startIsolatedDesktop(options = {}) {
  const root = options.repoRoot ?? repoRoot;
  const originalEnv = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const layout = prepareIsolatedDevLayout(root, { env: originalEnv, platform, homeDir: options.homeDir });
  const env = buildIsolatedDevEnvironment(layout, originalEnv);
  const invocation = resolvePnpmInvocation(['run', 'dev:desktop'], {
    npmExecPath: usablePnpmExecPath(env.npm_execpath, fs.existsSync),
    execPath: options.execPath ?? process.execPath,
    platform,
    comSpec: env.ComSpec,
  });
  const child = (options.spawn ?? spawn)(invocation.command, invocation.args, {
    cwd: root,
    env: { ...env, ...(invocation.env ?? {}) },
    stdio: 'inherit',
    shell: invocation.shell,
    ...(invocation.windowsVerbatimArguments !== undefined
      ? { windowsVerbatimArguments: invocation.windowsVerbatimArguments }
      : {}),
  });
  return { child, layout };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { child, layout } = startIsolatedDesktop();
    console.log('[dev:desktop:isolated] profile root → ' + layout.rootDir);
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => child.kill(signal));
    child.on('error', (error) => {
      console.error('[dev:desktop:isolated] launch failed: ' + error.message);
      process.exitCode = 1;
    });
    child.on('exit', (code) => { process.exitCode = code ?? 1; });
  } catch (error) {
    const code = error instanceof Error && /^[A-Z0-9_]+$/.test(error.message)
      ? error.message
      : 'ISOLATED_DEV_STARTUP_FAILED';
    console.error('[dev:desktop:isolated] ' + code);
    process.exitCode = 1;
  }
}
