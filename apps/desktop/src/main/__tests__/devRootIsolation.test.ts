import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveSingleInstanceLockUserDataDir } from '../devCliFlags';
import { configureIsolatedDevProfile, type IsolatedDevProfilePaths } from '../devRootIsolation';

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function fixture() {
  const workspaceRoot = mkdtempSync(path.join(os.tmpdir(), 'cindy-dev-root-'));
  temporaryDirectories.push(workspaceRoot);
  writeFileSync(path.join(workspaceRoot, 'pnpm-workspace.yaml'), 'packages: []');
  const rootDir = path.join(workspaceRoot, '.cindy-dev');
  const paths: IsolatedDevProfilePaths = {
    rootDir,
    appDataDir: path.join(rootDir, 'app-data'),
    userDataDir: path.join(rootDir, 'user-data'),
    cacheDir: path.join(rootDir, 'cache'),
    localAppDataDir: path.join(rootDir, 'local-app-data'),
    logsDir: path.join(rootDir, 'logs'),
    tempDir: path.join(rootDir, 'tmp'),
    sessionDataDir: path.join(rootDir, 'cache', 'session-data'),
    nodeCompileCacheDir: path.join(rootDir, 'cache', 'node-compile'),
    browserRuntimeDir: path.join(rootDir, 'user-data', 'browser-runtime'),
    crashDumpsDir: path.join(rootDir, 'crash-dumps'),
    hostDataDir: path.join(rootDir, 'host'),
  };
  for (const directory of [
    paths.rootDir, paths.appDataDir, paths.userDataDir, paths.cacheDir, paths.localAppDataDir,
    paths.logsDir, paths.tempDir, paths.sessionDataDir, paths.nodeCompileCacheDir,
    paths.browserRuntimeDir, paths.crashDumpsDir, paths.hostDataDir,
  ]) mkdirSync(directory, { recursive: true });
  const env: Record<string, string | undefined> = {
    CINDY_ISOLATED_DEV: '1',
    CINDY_ISOLATED_DEV_ROOT: paths.rootDir,
    CINDY_HOST_DATA_DIR: paths.hostDataDir,
    CINDY_HOST_APP_DATA_DIR: paths.appDataDir,
    XDT_ISOLATED: '1',
    XDT_ISOLATED_NAME: 'cindydev',
    XDT_USER_DATA_DIR: paths.userDataDir,
    XDT_USER_DATA_DIR_EPOCH: '1',
    XDT_BROWSER_RUNTIME_DIR: paths.browserRuntimeDir,
    APPDATA: paths.appDataDir,
    LOCALAPPDATA: paths.localAppDataDir,
    XDG_CONFIG_HOME: paths.appDataDir,
    XDG_DATA_HOME: paths.appDataDir,
    XDG_STATE_HOME: paths.appDataDir,
    XDG_CACHE_HOME: paths.cacheDir,
    TEMP: paths.tempDir,
    TMP: paths.tempDir,
    TMPDIR: paths.tempDir,
    NODE_COMPILE_CACHE: paths.nodeCompileCacheDir,
  };
  return { workspaceRoot, rootDir, paths, env };
}

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

describe('configureIsolatedDevProfile', () => {
  it('sets every Electron profile path inside the worktree before any production path lookup', () => {
    const h = fixture();
    const getPath = vi.fn(() => { throw new Error('production Electron path lookup'); });
    const setPath = vi.fn();
    const profile = configureIsolatedDevProfile({ setPath, getPath } as never, h.env, false, h.workspaceRoot);

    expect(profile).toMatchObject(h.paths);
    expect(setPath.mock.calls).toEqual([
      ['appData', h.paths.appDataDir],
      ['userData', h.paths.userDataDir],
      ['sessionData', h.paths.sessionDataDir],
      ['cache', h.paths.cacheDir],
      ['temp', h.paths.tempDir],
      ['logs', h.paths.logsDir],
      ['crashDumps', h.paths.crashDumpsDir],
    ]);
    expect(getPath).not.toHaveBeenCalled();
    for (const [, directory] of setPath.mock.calls) expect(isInside(h.rootDir, directory as string)).toBe(true);

    const singleInstanceLock = resolveSingleInstanceLockUserDataDir({ isPackaged: false, userDataDir: h.paths.userDataDir });
    expect(singleInstanceLock).toBe(path.join(h.paths.userDataDir, 'dev-single-instance-lock'));
    expect(isInside(h.rootDir, singleInstanceLock)).toBe(true);
  });

  it('fails closed when any inherited profile path points outside the dev root', () => {
    const h = fixture();
    const setPath = vi.fn();
    const env = { ...h.env, APPDATA: path.join(os.tmpdir(), 'production-appdata') };

    expect(() => configureIsolatedDevProfile({ setPath } as never, env, false, h.workspaceRoot))
      .toThrow('ISOLATED_DEV_ENVIRONMENT_INVALID');
    expect(setPath).not.toHaveBeenCalled();
  });

  it('fails closed in packaged builds and leaves ordinary development startup unchanged', () => {
    const h = fixture();
    const setPath = vi.fn();
    expect(() => configureIsolatedDevProfile({ setPath } as never, h.env, true, h.workspaceRoot))
      .toThrow('ISOLATED_DEV_MODE_INVALID');
    expect(configureIsolatedDevProfile({ setPath } as never, {}, false, h.workspaceRoot)).toBeNull();
    expect(setPath).not.toHaveBeenCalled();
  });

  it('fails closed when the explicit isolated startup marker or root is missing', () => {
    const h = fixture();
    expect(() => configureIsolatedDevProfile({ setPath: vi.fn() } as never, { ...h.env, CINDY_ISOLATED_DEV: undefined }, false, h.workspaceRoot))
      .toThrow('ISOLATED_DEV_MODE_INVALID');
    expect(() => configureIsolatedDevProfile({ setPath: vi.fn() } as never, { ...h.env, CINDY_ISOLATED_DEV_ROOT: undefined }, false, h.workspaceRoot))
      .toThrow('ISOLATED_DEV_MODE_INVALID');
  });

  it('refuses production Host attachment and does not partially set paths', () => {
    const h = fixture();
    const setPath = vi.fn();
    const env = { ...h.env, CINDY_HOST_API: 'http://127.0.0.1:49152' };

    expect(() => configureIsolatedDevProfile({ setPath } as never, env, false, h.workspaceRoot))
      .toThrow('ISOLATED_DEV_ENVIRONMENT_INVALID');
    expect(setPath).not.toHaveBeenCalled();
  });

  it('refuses personal-launch service mode and does not change paths', () => {
    const h = fixture();
    const setPath = vi.fn();
    const env = { ...h.env, CINDY_PERSONAL_LAUNCH_SERVICES: '1' };

    expect(() => configureIsolatedDevProfile({ setPath } as never, env, false, h.workspaceRoot))
      .toThrow('ISOLATED_DEV_ENVIRONMENT_INVALID');
    expect(setPath).not.toHaveBeenCalled();
  });
});
