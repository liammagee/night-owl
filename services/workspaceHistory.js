'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function historyRoot(profile) {
  const parent = path.dirname(profile);
  return path.basename(parent) === 'workspace-profiles' ? path.dirname(parent) : profile;
}

function workspaceProfiles(root) {
  const parent = path.join(root, 'workspace-profiles');
  if (!fs.existsSync(parent)) return [root];
  return [root, ...fs.readdirSync(parent, { withFileTypes: true })
    .filter(entry => entry.isDirectory()).map(entry => path.join(parent, entry.name))];
}

function processIsRunning(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code !== 'ESRCH'; }
}

function openWorkspaceHistory(root) {
  fs.mkdirSync(root, { recursive: true });
  root = fs.realpathSync(root);
  const db = new DatabaseSync(path.join(root, 'workspace-history.sqlite'));
  db.exec(`PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS folders (folder TEXT PRIMARY KEY, opened INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS windows (profile TEXT PRIMARY KEY, pid INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS preferences (name TEXT PRIMARY KEY, value INTEGER NOT NULL);`);
  const remember = db.prepare(`INSERT INTO folders VALUES (?, ?) ON CONFLICT(folder)
    DO UPDATE SET opened = MAX(opened, excluded.opened)`);
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try { fn(); db.exec('COMMIT'); }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  const trim = db.prepare('DELETE FROM folders WHERE folder IN (SELECT folder FROM folders ORDER BY opened DESC, rowid DESC LIMIT -1 OFFSET 100)');
  if (!db.prepare("SELECT 1 FROM preferences WHERE name = 'imported'").get()) {
    transaction(() => {
      for (const profile of workspaceProfiles(root)) {
        const file = path.join(profile, 'settings.json');
        if (!fs.existsSync(file)) continue;
        let settings;
        try { settings = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
        const modified = Math.floor(fs.statSync(file).mtimeMs);
        const recent = Array.isArray(settings?.recents?.workspaces) ? settings.recents.workspaces : [];
        for (const [index, entry] of recent.entries()) {
          const folder = typeof entry === 'string' ? entry : entry?.path;
          if (typeof folder === 'string' && path.isAbsolute(folder)) {
            remember.run(path.normalize(folder), Date.parse(entry?.lastOpened) || modified - index - 1);
          }
        }
        if (typeof settings?.workingDirectory === 'string' && path.isAbsolute(settings.workingDirectory)) {
          remember.run(path.normalize(settings.workingDirectory), modified);
        }
      }
      trim.run();
      db.exec("INSERT OR IGNORE INTO preferences VALUES ('imported', 1)");
    });
  }
  return {
    remember(folder) {
      if (typeof folder !== 'string' || !path.isAbsolute(folder)) return;
      transaction(() => { remember.run(path.normalize(folder), Date.now()); trim.run(); });
    },
    recent(limit) {
      return db.prepare('SELECT folder FROM folders ORDER BY opened DESC, rowid DESC LIMIT ?')
        .all(limit).map(row => row.folder);
    },
    get restoreEnabled() {
      return db.prepare("SELECT value FROM preferences WHERE name = 'restore'").get()?.value !== 0;
    },
    set restoreEnabled(enabled) {
      db.prepare("INSERT OR REPLACE INTO preferences VALUES ('restore', ?)").run(Number(enabled));
    },
    restorable() {
      const profiles = new Set(workspaceProfiles(root));
      return db.prepare('SELECT profile FROM windows ORDER BY rowid').all()
        .map(row => row.profile).filter(profile => profiles.has(profile) && fs.existsSync(path.join(profile, 'settings.json')));
    },
    isRunning(profile) {
      return processIsRunning(db.prepare('SELECT pid FROM windows WHERE profile = ?').get(profile)?.pid);
    },
    opened(profile, restoring) {
      profile = fs.realpathSync(profile);
      transaction(() => {
        if (!restoring) {
          // A newly opened workspace starts a new snapshot with its still-running peers.
          for (const row of db.prepare('SELECT profile, pid FROM windows').all()) {
            if (!processIsRunning(row.pid)) db.prepare('DELETE FROM windows WHERE profile = ?').run(row.profile);
          }
        }
        db.prepare('INSERT OR REPLACE INTO windows VALUES (?, ?)').run(profile, process.pid);
      });
    },
    closed(profile, retain) {
      const sql = retain ? 'UPDATE windows SET pid = 0 WHERE profile = ? AND pid = ?'
        : 'DELETE FROM windows WHERE profile = ? AND pid = ?';
      db.prepare(sql).run(fs.realpathSync(profile), process.pid);
    }
  };
}

module.exports = { historyRoot, openWorkspaceHistory };
