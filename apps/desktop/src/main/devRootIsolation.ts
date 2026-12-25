import { existsSync, lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';

export interface IsolatedDevProfilePaths {
  rootDir: string;
  appDataDir: string;
  userDataDir: string;
  cacheDir: string;
  localAppDataDir: string;
  logsDir: string;
  tempDir: string;
  sessionDataDir: string;
  nodeCompileCacheDir: string;
  browserRuntimeDir: string;
  crashDumpsDir: string;
  hostDataDir: string;
}

type Environment = Record<string, string | undefined>;
type ElectronPathSetter = { setPath(name: string, path: string): void };

function normalizePath(value: string): string {
  const resolved = path.resolve(value);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isWithin(root: string, candidate: string): boolean {
  const relative = path.relative(normalizePath(root), normalizePath(candidate));
  return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

function findWorkspaceRoot(startDir: string): string {
  let current = realpathSync.native(startDir);
  for (;;) {
    if (existsSync(path.join(current, 'pnpm-workspace.yaml'))) return current;
    const parent = path.dirname(current);
    if (parent === current) throw new Error('ISOLATED_DEV_WORKSPACE_NOT_FOUND');
    current = parent;
  }
}

function verifiedDirectory(directory: string, rootDir: string): string {
  const info = lstatSync(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('ISOLATED_DEV_PATH_NOT_DIRECTORY');
  const real = realpathSync.native(directory);
  if (normalizePath(real) !== normalizePath(directory) || (directory !== rootDir && !isWithin(rootDir, real))) {
    throw new Error('ISOLATED_DEV_PATH_REDIRECTED');
  }
  return real;
}

function canonicalEnvironmentPath(env: Environment, name: string, expected: string, rootDir: string): void {
  const value = env[name];
  if (!value || !path.isAbsolute(value)) throw new Error('ISOLATED_DEV_ENVIRONMENT_INVALID');
  let real: string;
  try {
    real = realpathSync.native(value);
  } catch {
    throw new Error('ISOLATED_DEV_ENVIRONMENT_INVALID');
  }
  if (normalizePath(real) !== normalizePath(expected) || !isWithin(rootDir, real)) {
    throw new Error('ISOLATED_DEV_ENVIRONMENT_INVALID');
  }
}

export function resolveIsolatedDevProfile(input: {
  env: Environment;
  isPackaged: boolean;
  cwd: string;
}): IsolatedDevProfilePaths | null {
  const isolatedMarker = input.env.CINDY_ISOLATED_DEV;
  const configuredRoot = input.env.CINDY_ISOLATED_DEV_ROOT?.trim();
  if (!isolatedMarker && !configuredRoot) return null;
  if (isolatedMarker !== '1' || !configuredRoot) throw new Error('ISOLATED_DEV_MODE_INVALID');
  if (input.isPackaged || !path.isAbsolute(configuredRoot)) throw new Error('ISOLATED_DEV_MODE_INVALID');

  const workspaceRoot = findWorkspaceRoot(input.cwd);
  const rootDir = path.join(workspaceRoot, '.cindy-dev');
  if (normalizePath(configuredRoot) !== normalizePath(rootDir)) throw new Error('ISOLATED_DEV_ROOT_INVALID');
  verifiedDirectory(rootDir, rootDir);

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

  for (const directory of Object.values(paths).slice(1)) verifiedDirectory(directory, rootDir);
  for (const [name, expected] of [
    ['APPDATA', paths.appDataDir],
    ['LOCALAPPDATA', paths.localAppDataDir],
    ['XDG_CONFIG_HOME', paths.appDataDir],
    ['XDG_DATA_HOME', paths.appDataDir],
    ['XDG_STATE_HOME', paths.appDataDir],
    ['XDG_CACHE_HOME', paths.cacheDir],
    ['TEMP', paths.tempDir],
    ['TMP', paths.tempDir],
    ['TMPDIR', paths.tempDir],
    ['NODE_COMPILE_CACHE', paths.nodeCompileCacheDir],
    ['XDT_USER_DATA_DIR', paths.userDataDir],
    ['XDT_BROWSER_RUNTIME_DIR', paths.browserRuntimeDir],
    ['CINDY_HOST_DATA_DIR', paths.hostDataDir],
    ['CINDY_HOST_APP_DATA_DIR', paths.appDataDir],
  ] as const) canonicalEnvironmentPath(input.env, name, expected, rootDir);

  if (isolatedMarker !== '1' || input.env.XDT_ISOLATED !== '1' || input.env.XDT_ISOLATED_NAME !== 'cindydev' ||
      input.env.XDT_USER_DATA_DIR_EPOCH !== '1' || input.env.CINDY_HOST_API?.trim() ||
      input.env.CINDY_HOST_INSTANCE?.trim() || input.env.CINDY_HOST_OWNER?.trim() ||
      input.env.CINDY_PERSONAL_LAUNCH_SERVICES === '1') {
    throw new Error('ISOLATED_DEV_ENVIRONMENT_INVALID');
  }

  return Object.freeze(paths);
}

export function applyIsolatedDevProfilePaths(appPaths: ElectronPathSetter, paths: IsolatedDevProfilePaths): void {
  for (const [name, directory] of [
    ['appData', paths.appDataDir],
    ['userData', paths.userDataDir],
    ['sessionData', paths.sessionDataDir],
    ['cache', paths.cacheDir],
    ['temp', paths.tempDir],
    ['logs', paths.logsDir],
    ['crashDumps', paths.crashDumpsDir],
  ] as const) appPaths.setPath(name, directory);
}

export function configureIsolatedDevProfile(
  appPaths: ElectronPathSetter,
  env: Environment,
  isPackaged: boolean,
  cwd: string,
): IsolatedDevProfilePaths | null {
  const paths = resolveIsolatedDevProfile({ env, isPackaged, cwd });
  if (paths) applyIsolatedDevProfilePaths(appPaths, paths);
  return paths;
}
