import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function pathApi(platform) {
  return platform === 'win32' ? path.win32 : path.posix;
}

function normalizePath(value, platform) {
  const resolved = pathApi(platform).resolve(value);
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isWithinOrEqual(parent, candidate, platform) {
  const impl = pathApi(platform);
  const relative = impl.relative(normalizePath(parent, platform), normalizePath(candidate, platform));
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + impl.sep) && !impl.isAbsolute(relative));
}

function assertSeparateFromProfileRoots(devRoot, env, homeDir, platform) {
  const roots = [env.APPDATA, env.LOCALAPPDATA, env.XDG_CONFIG_HOME, env.XDG_DATA_HOME, env.XDG_STATE_HOME, env.XDG_CACHE_HOME];
  if (platform === 'win32') {
    roots.push(path.win32.join(homeDir, 'AppData', 'Roaming'), path.win32.join(homeDir, 'AppData', 'Local'));
  } else if (platform === 'darwin') {
    roots.push(path.posix.join(homeDir, 'Library', 'Application Support'));
  } else {
    roots.push(path.posix.join(homeDir, '.config'), path.posix.join(homeDir, '.local', 'share'), path.posix.join(homeDir, '.cache'));
  }
  for (const profileRoot of roots) {
    if (!profileRoot || !pathApi(platform).isAbsolute(profileRoot)) continue;
    if (isWithinOrEqual(profileRoot, devRoot, platform) || isWithinOrEqual(devRoot, profileRoot, platform)) {
      throw new Error('ISOLATED_DEV_ROOT_OVERLAPS_PROFILE');
    }
  }
}

function ensureDirectory(directory) {
  try {
    fs.mkdirSync(directory, { mode: 0o700 });
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
  }
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('ISOLATED_DEV_PATH_NOT_DIRECTORY');
  if (normalizePath(fs.realpathSync.native(directory), process.platform) !== normalizePath(directory, process.platform)) {
    throw new Error('ISOLATED_DEV_PATH_REDIRECTED');
  }
}

function ensureChildDirectory(rootDir, target) {
  const impl = pathApi(process.platform);
  const relative = impl.relative(rootDir, target);
  if (!relative || relative === '..' || relative.startsWith('..' + impl.sep) || impl.isAbsolute(relative)) {
    throw new Error('ISOLATED_DEV_PATH_OUTSIDE_ROOT');
  }
  let current = rootDir;
  for (const part of relative.split(impl.sep)) {
    current = impl.join(current, part);
    ensureDirectory(current);
    if (!isWithinOrEqual(rootDir, fs.realpathSync.native(current), process.platform)) {
      throw new Error('ISOLATED_DEV_PATH_OUTSIDE_ROOT');
    }
  }
}

export function resolveIsolatedDevLayout(repoRoot, options = {}) {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const homeDir = options.homeDir ?? os.homedir();
  const repo = fs.realpathSync.native(repoRoot);
  const rootDir = pathApi(platform).join(repo, '.cindy-dev');
  assertSeparateFromProfileRoots(rootDir, env, homeDir, platform);
  return Object.freeze({
    rootDir,
    appDataDir: pathApi(platform).join(rootDir, 'app-data'),
    userDataDir: pathApi(platform).join(rootDir, 'user-data'),
    cacheDir: pathApi(platform).join(rootDir, 'cache'),
    localAppDataDir: pathApi(platform).join(rootDir, 'local-app-data'),
    logsDir: pathApi(platform).join(rootDir, 'logs'),
    tempDir: pathApi(platform).join(rootDir, 'tmp'),
    sessionDataDir: pathApi(platform).join(rootDir, 'cache', 'session-data'),
    nodeCompileCacheDir: pathApi(platform).join(rootDir, 'cache', 'node-compile'),
    browserRuntimeDir: pathApi(platform).join(rootDir, 'user-data', 'browser-runtime'),
    crashDumpsDir: pathApi(platform).join(rootDir, 'crash-dumps'),
    hostDataDir: pathApi(platform).join(rootDir, 'host'),
  });
}

export function prepareIsolatedDevLayout(repoRoot, options = {}) {
  const layout = resolveIsolatedDevLayout(repoRoot, options);
  ensureDirectory(layout.rootDir);
  for (const directory of [
    layout.appDataDir,
    layout.userDataDir,
    layout.cacheDir,
    layout.localAppDataDir,
    layout.logsDir,
    layout.tempDir,
    layout.sessionDataDir,
    layout.nodeCompileCacheDir,
    layout.browserRuntimeDir,
    layout.crashDumpsDir,
    layout.hostDataDir,
  ]) {
    ensureChildDirectory(layout.rootDir, directory);
  }
  return layout;
}

export function buildIsolatedDevEnvironment(layout, baseEnv = process.env) {
  const env = {
    ...baseEnv,
    CINDY_ISOLATED_DEV: '1',
    CINDY_ISOLATED_DEV_ROOT: layout.rootDir,
    CINDY_HOST_DATA_DIR: layout.hostDataDir,
    CINDY_HOST_APP_DATA_DIR: layout.appDataDir,
    XDT_ISOLATED: '1',
    XDT_ISOLATED_NAME: 'cindydev',
    XDT_USER_DATA_DIR: layout.userDataDir,
    XDT_USER_DATA_DIR_EPOCH: '1',
    XDT_BROWSER_RUNTIME_DIR: layout.browserRuntimeDir,
    APPDATA: layout.appDataDir,
    LOCALAPPDATA: layout.localAppDataDir,
    XDG_CONFIG_HOME: layout.appDataDir,
    XDG_DATA_HOME: layout.appDataDir,
    XDG_STATE_HOME: layout.appDataDir,
    XDG_CACHE_HOME: layout.cacheDir,
    TEMP: layout.tempDir,
    TMP: layout.tempDir,
    TMPDIR: layout.tempDir,
    NODE_COMPILE_CACHE: layout.nodeCompileCacheDir,
  };
  delete env.CINDY_HOST_API;
  delete env.CINDY_HOST_INSTANCE;
  delete env.CINDY_HOST_OWNER;
  delete env.XDT_DEVICE_ID_OVERRIDE;
  delete env.CINDY_PERSONAL_LAUNCH_SERVICES;
  delete env.CINDY_PERSONAL_MONITOR_DIR;
  delete env.CINDY_PERSONAL_GENERATION;
  delete env.CINDY_PERSONAL_ASSET_DIGEST;
  return env;
}
