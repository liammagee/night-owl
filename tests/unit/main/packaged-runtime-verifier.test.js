const path = require('path');
const {
  requiredNativeRuntimeFiles,
  defaultPackagedAppPath,
  resolveResourcesPath,
  verifyPackagedRuntime
} = require('../../../scripts/verify-packaged-runtime');

const REQUIRED_NATIVE_RUNTIME_FILES = requiredNativeRuntimeFiles('darwin');

describe('packaged runtime verifier', () => {
  test('uses the architecture-specific macOS unpacked app by default', () => {
    expect(defaultPackagedAppPath({ platform: 'darwin', verifyArchive: () => ({ verifiedFiles: 2, errors: [] }), arch: 'arm64' }))
      .toBe(path.resolve('dist/mac-arm64/NightOwl.app'));
    expect(defaultPackagedAppPath({ platform: 'darwin', verifyArchive: () => ({ verifiedFiles: 2, errors: [] }), arch: 'x64' }))
      .toBe(path.resolve('dist/mac/NightOwl.app'));
  });

  test('resolves the macOS Resources directory', () => {
    expect(resolveResourcesPath('/tmp/NightOwl.app', { platform: 'darwin' }))
      .toBe('/tmp/NightOwl.app/Contents/Resources');
  });

  test('accepts a complete ASAR and native unpacked payload', () => {
    const appPath = '/tmp/NightOwl.app';
    const resources = `${appPath}/Contents/Resources`;
    const present = new Set([
      `${resources}/app.asar`,
      ...REQUIRED_NATIVE_RUNTIME_FILES.map(file => `${resources}/app.asar.unpacked/${file}`)
    ]);

    expect(verifyPackagedRuntime(appPath, {
      platform: 'darwin', verifyArchive: () => ({ verifiedFiles: 2, errors: [] }),
      existsSync: filePath => present.has(filePath)
    })).toMatchObject({ ok: true, missing: [] });
  });

  test('rejects an empty app.asar.unpacked directory with actionable paths', () => {
    const appPath = '/tmp/NightOwl.app';
    const resources = `${appPath}/Contents/Resources`;
    const result = verifyPackagedRuntime(appPath, {
      platform: 'darwin', verifyArchive: () => ({ verifiedFiles: 2, errors: [] }),
      existsSync: filePath => filePath === `${resources}/app.asar`
    });

    expect(result.ok).toBe(false);
    expect(result.missing).toEqual(REQUIRED_NATIVE_RUNTIME_FILES);
    expect(result.missing).toContain('node_modules/sqlite3/package.json');
  });
});

test('accepts only a matching N-API SQLite prebuild when the compiled binding is absent', () => {
  const root = '/tmp/NightOwl.app/Contents/Resources';
  const present = new Set([`${root}/app.asar`, ...REQUIRED_NATIVE_RUNTIME_FILES.filter(p => !p.endsWith('better_sqlite3.node')).map(p => `${root}/app.asar.unpacked/${p}`)]);
  present.add(`${root}/app.asar.unpacked/node_modules/better-sqlite3/prebuilds/darwin-arm64.node`);
  const options = { platform: 'darwin', verifyArchive: () => ({ verifiedFiles: 2, errors: [] }), arch: 'arm64', existsSync: p => present.has(p) };
  expect(verifyPackagedRuntime('/tmp/NightOwl.app', options).ok).toBe(true);
  expect(verifyPackagedRuntime('/tmp/NightOwl.app', { ...options, arch: 'x64' }).ok).toBe(false);
});

describe('real archive integrity', () => {
  const fs = require('fs');
  const os = require('os');
  const asar = require('@electron/asar');
  const { finished } = require('stream/promises');
  let root, archive;
  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'nightowl-asar-check-'));
    const source = path.join(root, 'source');
    fs.mkdirSync(source);
    fs.writeFileSync(path.join(source, 'package.json'), JSON.stringify({ main: 'main.js' }));
    fs.writeFileSync(path.join(source, 'main.js'), 'console.log("valid");');
    const resources = path.join(root, 'resources'); fs.mkdirSync(resources);
    archive = path.join(resources, 'app.asar');
    await finished(await asar.createPackage(source, archive));
  });
  afterEach(() => { asar.uncacheAll(); fs.rmSync(root, { recursive: true, force: true }); });
  test('accepts intact contents and rejects changed bytes even when all files exist', () => {
    const options = { platform: 'linux', existsSync: () => true };
    expect(verifyPackagedRuntime(root, options).ok).toBe(true);
    const bytes = fs.readFileSync(archive); bytes[bytes.length - 1] ^= 1; fs.writeFileSync(archive, bytes);
    expect(verifyPackagedRuntime(root, options).ok).toBe(false);
  });
  test('unpacked native bytes may change during signing, but must remain present', async () => {
    const source = path.join(root, 'source');
    fs.writeFileSync(path.join(source, 'binding.node'), 'unsigned fixture');
    await finished(await asar.createPackageWithOptions(source, archive, { unpack: '*.node' }));
    fs.writeFileSync(`${archive}.unpacked/binding.node`, 'signed fixture');
    expect(verifyPackagedRuntime(root, { platform: 'linux', existsSync: () => true }).ok).toBe(true);
    fs.unlinkSync(`${archive}.unpacked/binding.node`);
    expect(verifyPackagedRuntime(root, { platform: 'linux', existsSync: () => true }).ok).toBe(false);
  });
  test('rejects malformed archive headers rather than accepting presence alone', () => {
    fs.writeFileSync(archive, 'not an archive');
    expect(verifyPackagedRuntime(root, { platform: 'linux', existsSync: () => true }).ok).toBe(false);
  });
});


test('Windows verification requires ConPTY and legacy terminal helper files', () => {
  const required = requiredNativeRuntimeFiles('win32');
  expect(required).toContain('node_modules/node-pty/build/Release/conpty.node');
  expect(required).toContain('node_modules/node-pty/build/Release/conpty_console_list.node');
  expect(required).toContain('node_modules/node-pty/build/Release/winpty-agent.exe');
  expect(required.some(file => file.endsWith('spawn-helper'))).toBe(false);
  const result = verifyPackagedRuntime('/tmp/windows-app', {
    platform: 'win32', verifyArchive: () => ({ verifiedFiles: 2, errors: [] }),
    existsSync: file => !file.endsWith('conpty_console_list.node')
  });
  expect(result.ok).toBe(false);
  expect(result.missing).toEqual(['node_modules/node-pty/build/Release/conpty_console_list.node']);
});
