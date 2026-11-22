// === Credential Store ===
// Wraps Electron safeStorage so source adapters can persist API keys / OAuth
// tokens without ever putting them in plaintext on disk.
//
// On macOS this round-trips through Keychain Services. On Windows, DPAPI.
// On Linux, libsecret/kwallet — and if neither is available the platform
// falls back to a basic-encryption mode we surface to the caller via the
// `protected` flag so the UI can warn the user.

const path = require('path');
const fs = require('fs');
const { atomicWriteFile } = require('./fileWrites');

function validateIdentifier(value) {
    if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value) || value.includes('__')) {
        throw new TypeError('Credential identifier must contain 1-128 letters, digits, single underscores or hyphens.');
    }
    return value;
}

class CredentialStore {
    constructor() {
        this.baseDir = null;
        this.safeStorage = null;
    }

    async initialize(userDataPath) {
        // Lazy-require electron so this module is testable in plain Node.
        try {
            this.safeStorage = require('electron').safeStorage;
        } catch (_) {
            this.safeStorage = null;
        }
        this.baseDir = path.join(userDataPath, 'research-feed', 'credentials');
        if (!fs.existsSync(this.baseDir)) fs.mkdirSync(this.baseDir, { recursive: true, mode: 0o700 });
    }

    isAvailable() {
        return Boolean(this.safeStorage && this.safeStorage.isEncryptionAvailable());
    }

    /**
     * On Linux without libsecret/kwallet, Electron falls back to an in-memory
     * "basic" encryption that does not survive an OS keychain change. We
     * surface this so the UI can warn the user before they save real secrets.
     */
    backendInfo() {
        if (!this.safeStorage) return { available: false, backend: 'none' };
        if (typeof this.safeStorage.getSelectedStorageBackend === 'function') {
            const backend = this.safeStorage.getSelectedStorageBackend();
            const protectedBackend = backend !== 'basic_text' && backend !== 'unknown';
            return {
                available: this.safeStorage.isEncryptionAvailable(),
                backend,
                protected: protectedBackend
            };
        }
        return {
            available: this.safeStorage.isEncryptionAvailable(),
            backend: process.platform === 'darwin' ? 'keychain' :
                     process.platform === 'win32' ? 'dpapi' : 'unknown',
            protected: this.safeStorage.isEncryptionAvailable()
        };
    }

    _filePath(sourceId, name) {
        const safeSource = validateIdentifier(sourceId);
        const safeName = validateIdentifier(name);
        return path.join(this.baseDir, `${safeSource}__${safeName}.bin`);
    }

    async set(sourceId, name, value) {
        if (!this.safeStorage || !this.safeStorage.isEncryptionAvailable()) {
            throw new Error('Encryption is not available on this platform.');
        }
        const buf = this.safeStorage.encryptString(String(value));
        await atomicWriteFile(this._filePath(sourceId, name), buf, { mode: 0o600 });
    }

    async get(sourceId, name) {
        const fp = this._filePath(sourceId, name);
        if (!this.safeStorage || !this.safeStorage.isEncryptionAvailable()) {
            return null;
        }
        let buf;
        try { buf = await fs.promises.readFile(fp); }
        catch (error) { if (error.code === 'ENOENT') return null; throw error; }
        try {
            return this.safeStorage.decryptString(buf);
        } catch (err) {
            console.warn('[CredentialStore] decrypt failed for', sourceId, name, err.message);
            return null;
        }
    }

    async delete(sourceId, name) {
        const fp = this._filePath(sourceId, name);
        try { await fs.promises.unlink(fp); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
    }

    async list(sourceId) {
        if (!fs.existsSync(this.baseDir)) return [];
        const files = await fs.promises.readdir(this.baseDir);
        const prefix = validateIdentifier(sourceId) + '__';
        return files
            .filter((f) => f.startsWith(prefix) && f.endsWith('.bin'))
            .map((f) => f.slice(prefix.length, -4));
    }
}

let singleton = null;
function getCredentialStore() {
    if (!singleton) singleton = new CredentialStore();
    return singleton;
}

module.exports = { CredentialStore, getCredentialStore };
