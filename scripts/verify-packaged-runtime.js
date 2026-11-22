#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const REQUIRED_NATIVE_RUNTIME_FILES = Object.freeze([
  'node_modules/sqlite3/package.json',
  'node_modules/sqlite3/build/Release/node_sqlite3.node',
  'node_modules/better-sqlite3/package.json',
  'node_modules/better-sqlite3/build/Release/better_sqlite3.node',
  'node_modules/node-pty/package.json',
  'node_modules/node-pty/build/Release/pty.node'
]);

function requiredNativeRuntimeFiles(platform = process.platform) {
  const helpers = platform === 'win32'
    ? ['conpty.node', 'conpty_console_list.node', 'winpty.dll', 'winpty-agent.exe']
    : ['spawn-helper'];
  return [...REQUIRED_NATIVE_RUNTIME_FILES,
    ...helpers.map(name => `node_modules/node-pty/build/Release/${name}`)];
}

function defaultPackagedAppPath(options = {}) {
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  if (platform === 'darwin') {
    return path.resolve('dist', arch === 'arm64' ? 'mac-arm64' : 'mac', 'NightOwl.app');
  }
  if (platform === 'win32') {
    return path.resolve('dist', 'win-unpacked');
  }
  return path.resolve('dist', 'linux-unpacked');
}

function resolveResourcesPath(appPath, options = {}) {
  const platform = options.platform || process.platform;
  if (platform === 'darwin' || appPath.endsWith('.app')) {
    return path.join(appPath, 'Contents', 'Resources');
  }
  return path.join(appPath, 'resources');
}

// Presence alone cannot detect a truncated archive or shifted file offsets.
function verifyArchive(asarPath) {
  const asar = require('@electron/asar');
  let verifiedFiles = 0;
  const errors = [];
  try {
    asar.uncache(asarPath);
    for (const entry of asar.listPackage(asarPath)) {
      const relative = entry.replace(/^[/\\]+/, '');
      const stat = asar.statFile(asarPath, relative, false);
      if (stat.files || stat.link) continue;
      // Signing legitimately changes unpacked native binaries after ASAR creation.
      // Check their presence here; platform signature/load checks remain separate.
      if (stat.unpacked) {
        if (!fs.existsSync(path.join(`${asarPath}.unpacked`, relative))) errors.push(`Missing unpacked file: ${relative}`);
        continue;
      }
      const bytes = asar.extractFile(asarPath, relative);
      if (stat.integrity?.algorithm !== 'SHA256' || bytes.length !== stat.size ||
          crypto.createHash('sha256').update(bytes).digest('hex') !== stat.integrity.hash) {
        errors.push(`Archive integrity mismatch: ${relative}`);
        if (errors.length >= 20) break;
      } else verifiedFiles++;
    }
    const manifest = JSON.parse(asar.extractFile(asarPath, 'package.json').toString('utf8'));
    if (typeof manifest.main !== 'string' || path.posix.isAbsolute(manifest.main) ||
        manifest.main.split(/[\\/]/).includes('..') || !asar.extractFile(asarPath, manifest.main).length) {
      errors.push('Archive has an invalid or empty main entry point');
    }
  } catch (error) {
    errors.push(`Cannot read packaged application: ${error.message}`);
  } finally {
    asar.uncache(asarPath);
  }
  return { verifiedFiles, errors };
}

function verifyPackagedRuntime(appPath, options = {}) {
  const exists = options.existsSync || fs.existsSync;
  const resolvedAppPath = path.resolve(appPath);
  const resourcesPath = resolveResourcesPath(resolvedAppPath, options);
  const asarPath = path.join(resourcesPath, 'app.asar');
  const unpackedPath = path.join(resourcesPath, 'app.asar.unpacked');
  const missing = [];

  if (!exists(asarPath)) missing.push('app.asar');
  const requiredFiles = requiredNativeRuntimeFiles(options.platform || process.platform);
  for (const relativePath of requiredFiles) {
    if (exists(path.join(unpackedPath, relativePath))) continue;
    if (relativePath === 'node_modules/better-sqlite3/build/Release/better_sqlite3.node') {
      const platform = options.platform || process.platform;
      const arch = options.arch || process.arch;
      const prebuilt = `node_modules/better-sqlite3/prebuilds/${platform}-${arch}.node`;
      if (exists(path.join(unpackedPath, prebuilt))) continue;
    }
    missing.push(relativePath);
  }

  const archive = exists(asarPath)
    ? (options.verifyArchive || verifyArchive)(asarPath)
    : { verifiedFiles: 0, errors: [] };
  return {
    ok: missing.length === 0 && archive.errors.length === 0,
    archiveErrors: archive.errors,
    verifiedArchiveFiles: archive.verifiedFiles,
    appPath: resolvedAppPath,
    resourcesPath,
    unpackedPath,
    requiredFiles,
    missing
  };
}

function main() {
  const appPath = process.argv[2] || process.env.NIGHTOWL_PACKAGED_APP || defaultPackagedAppPath();
  const result = verifyPackagedRuntime(appPath);
  if (!result.ok) {
    console.error('[packaged-runtime] invalid packaged runtime:');
    for (const relativePath of result.missing) console.error(`  - ${relativePath}`);
    for (const error of result.archiveErrors) console.error(`  - ${error}`);
    console.error(`[packaged-runtime] checked ${result.appPath}`);
    process.exitCode = 1;
    return;
  }
  console.log(`[packaged-runtime] verified ${result.requiredFiles.length} native runtime files`);
  console.log(`[packaged-runtime] verified ${result.verifiedArchiveFiles} archive file hashes`);
  console.log(`[packaged-runtime] app: ${result.appPath}`);
}

if (require.main === module) main();

module.exports = {
  REQUIRED_NATIVE_RUNTIME_FILES,
  requiredNativeRuntimeFiles,
  defaultPackagedAppPath,
  resolveResourcesPath,
  verifyPackagedRuntime,
  verifyArchive
};
