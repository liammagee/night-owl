const fs = require('fs');
const os = require('os');
const path = require('path');
const { CredentialStore } = require('../../../services/credentialStore');
describe('credential persistence without a live keychain', () => {
  let dir, store;
  beforeEach(async () => {
    dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'nightowl-credentials-'));
    store = new CredentialStore(); await store.initialize(dir);
    store.safeStorage = { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(`encrypted:${value}`), decryptString: buf => buf.toString().slice(10) };
  });
  afterEach(async () => { jest.restoreAllMocks(); await fs.promises.rm(dir, { recursive: true, force: true }); });
  test('ambiguous source/name pairs cannot overwrite or read another credential', async () => {
    await store.set('source', 'token', 'original');
    await expect(store.set('source/', 'token', 'other')).rejects.toThrow(/identifier/i);
    await expect(store.set('source__token', 'extra', 'other')).rejects.toThrow(/identifier/i);
    expect(await store.get('source', 'token')).toBe('original');
  });
  test('a failed staged replacement preserves the previous encrypted credential', async () => {
    await store.set('source', 'token', 'original');
    jest.spyOn(fs.promises, 'rename').mockRejectedValueOnce(new Error('disk failure'));
    await expect(store.set('source', 'token', 'new')).rejects.toThrow('disk failure');
    expect(await store.get('source', 'token')).toBe('original');
    expect(await fs.promises.readdir(store.baseDir)).toEqual(['source__token.bin']);
  });
  (process.platform === 'win32' ? test.skip : test)('credential files are owner-only even under a permissive umask', async () => {
    const old = process.umask(0);
    try { await store.set('source', 'token', 'secret'); } finally { process.umask(old); }
    expect((await fs.promises.stat(store._filePath('source', 'token'))).mode & 0o777).toBe(0o600);
  });
});
