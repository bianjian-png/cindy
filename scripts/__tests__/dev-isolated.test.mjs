import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildIsolatedDevEnvironment, prepareIsolatedDevLayout, resolveIsolatedDevLayout } from '../dev-isolated-core.mjs';
import { startIsolatedDesktop } from '../dev-isolated.mjs';

function within(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

function fixture(t) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cindy-isolated-dev-'));
  const repoRoot = path.join(tempRoot, 'repo');
  fs.mkdirSync(repoRoot);
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
  return { tempRoot, repoRoot };
}

test('all isolated profile paths are under the worktree root and replace inherited production profile paths', (t) => {
  const { tempRoot, repoRoot } = fixture(t);
  const productionAppData = path.join(tempRoot, 'production-appdata');
  const productionLocalAppData = path.join(tempRoot, 'production-local-appdata');
  const inherited = {
    APPDATA: productionAppData,
    LOCALAPPDATA: productionLocalAppData,
    CINDY_HOST_API: 'http://127.0.0.1:49152',
    CINDY_HOST_INSTANCE: 'production-host',
    CINDY_HOST_OWNER: 'production-owner',
    XDT_DEVICE_ID_OVERRIDE: 'production-device',
    CINDY_PERSONAL_LAUNCH_SERVICES: '1',
    CINDY_PERSONAL_MONITOR_DIR: path.join(tempRoot, 'production-monitor'),
    CINDY_PERSONAL_GENERATION: '11111111-1111-1111-1111-111111111111',
    CINDY_PERSONAL_ASSET_DIGEST: 'production-assets',
    NODE_COMPILE_CACHE: path.join(tempRoot, 'production-node-cache'),
  };
  const layout = prepareIsolatedDevLayout(repoRoot, { env: inherited, platform: process.platform, homeDir: tempRoot });
  const childEnv = buildIsolatedDevEnvironment(layout, inherited);

  for (const directory of Object.values(layout)) assert.equal(within(layout.rootDir, directory), true, directory);
  assert.equal(childEnv.APPDATA, layout.appDataDir);
  assert.equal(childEnv.LOCALAPPDATA, layout.localAppDataDir);
  assert.equal(childEnv.XDT_USER_DATA_DIR, layout.userDataDir);
  assert.equal(childEnv.NODE_COMPILE_CACHE, layout.nodeCompileCacheDir);
  assert.equal(childEnv.TEMP, layout.tempDir);
  assert.equal(childEnv.TMP, layout.tempDir);
  assert.equal(childEnv.TMPDIR, layout.tempDir);
  assert.equal(childEnv.XDG_CACHE_HOME, layout.cacheDir);
  assert.equal(childEnv.CINDY_HOST_DATA_DIR, layout.hostDataDir);
  assert.equal(childEnv.CINDY_ISOLATED_DEV, '1');
  assert.equal(childEnv.CINDY_HOST_API, undefined);
  assert.equal(childEnv.CINDY_HOST_INSTANCE, undefined);
  assert.equal(childEnv.CINDY_HOST_OWNER, undefined);
  assert.equal(childEnv.XDT_DEVICE_ID_OVERRIDE, undefined);
  assert.equal(childEnv.CINDY_PERSONAL_LAUNCH_SERVICES, undefined);
  assert.equal(childEnv.CINDY_PERSONAL_MONITOR_DIR, undefined);
  assert.equal(childEnv.CINDY_PERSONAL_GENERATION, undefined);
  assert.equal(childEnv.CINDY_PERSONAL_ASSET_DIGEST, undefined);
  assert.equal(childEnv.APPDATA === productionAppData, false);
  assert.equal(childEnv.LOCALAPPDATA === productionLocalAppData, false);
  assert.equal(inherited.APPDATA, productionAppData);
  assert.equal(inherited.NODE_COMPILE_CACHE, path.join(tempRoot, 'production-node-cache'));
});

test('a worktree inside a configured production profile root is rejected before creating the dev root', (t) => {
  const { tempRoot } = fixture(t);
  const appData = path.join(tempRoot, 'roaming');
  const repoRoot = path.join(appData, 'checkout');
  fs.mkdirSync(repoRoot, { recursive: true });

  assert.throws(() => prepareIsolatedDevLayout(repoRoot, {
    env: { APPDATA: appData },
    platform: process.platform,
    homeDir: tempRoot,
  }), { message: 'ISOLATED_DEV_ROOT_OVERLAPS_PROFILE' });
  assert.equal(fs.existsSync(path.join(repoRoot, '.cindy-dev')), false);
});

test('an existing profile directory redirect is refused without writing through it', (t) => {
  const { tempRoot, repoRoot } = fixture(t);
  const rootDir = path.join(repoRoot, '.cindy-dev');
  const outside = path.join(tempRoot, 'outside');
  fs.mkdirSync(rootDir);
  fs.mkdirSync(outside);
  try {
    fs.symlinkSync(outside, path.join(rootDir, 'user-data'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch {
    t.skip('directory links are unavailable in this environment');
    return;
  }

  assert.throws(() => prepareIsolatedDevLayout(repoRoot, { env: {}, platform: process.platform, homeDir: tempRoot }));
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('the launch command passes only the validated isolated layout to the desktop dev script', (t) => {
  const { tempRoot, repoRoot } = fixture(t);
  const pnpmEntry = path.join(tempRoot, 'pnpm.cjs');
  fs.writeFileSync(pnpmEntry, '');
  const calls = [];
  const fakeSpawn = (command, args, options) => {
    calls.push({ command, args, options });
    return { kill() {}, on() {} };
  };
  const started = startIsolatedDesktop({
    repoRoot,
    env: { APPDATA: path.join(tempRoot, 'production-appdata'), npm_execpath: pnpmEntry },
    platform: process.platform,
    homeDir: tempRoot,
    execPath: process.execPath,
    spawn: fakeSpawn,
  });

  assert.equal(started.layout.rootDir, path.join(repoRoot, '.cindy-dev'));
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args.slice(-2), ['run', 'dev:desktop']);
  assert.equal(calls[0].options.cwd, repoRoot);
  assert.equal(calls[0].options.env.CINDY_ISOLATED_DEV_ROOT, started.layout.rootDir);
  assert.equal(calls[0].options.env.APPDATA, started.layout.appDataDir);
});

test('profile resolution derives paths from the worktree instead of the inherited APPDATA', (t) => {
  const { tempRoot, repoRoot } = fixture(t);
  const layout = resolveIsolatedDevLayout(repoRoot, {
    env: { APPDATA: path.join(tempRoot, 'production-appdata') },
    platform: process.platform,
    homeDir: tempRoot,
  });
  assert.equal(layout.rootDir, path.join(repoRoot, '.cindy-dev'));
  assert.equal(layout.appDataDir, path.join(layout.rootDir, 'app-data'));
});
