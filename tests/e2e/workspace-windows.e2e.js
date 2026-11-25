const { test, expect, _electron: electron } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { getWorkspaceUserDataPath } = require('../../services/cliWorkspaceProfile');

test('recent folders span profiles and a plain launch restores the previous workspace windows', async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nightowl-windows-')));
  const root = path.join(tmp, 'profiles');
  const folders = ['first', 'second', 'closed'].map(name => path.join(tmp, name));
  const profiles = folders.map(folder => getWorkspaceUserDataPath(folder, { baseUserDataPath: root }));
  const apps = new Set();
  const owned = new Set();
  let db;
  async function launch(folder) {
    const profile = folder ? profiles[folders.indexOf(folder)] : path.join(tmp, 'profile-alias');
    const executablePath = process.env.NIGHTOWL_SESSION_TEST_EXECUTABLE;
    const args = executablePath ? [] : [path.resolve(__dirname, '../..')];
    args.push(`--user-data-dir=${profile}`);
    if (folder) args.push(`--nightowl-user-data-dir=${profile}`, folder);
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NIGHTOWL_WORKSPACE_USER_DATA_DIR;
    const app = await electron.launch({ args, env, executablePath });
    apps.add(app);
    const pid = await app.evaluate(() => process.pid);
    owned.add(pid);
    const page = await app.firstWindow();
    await page.waitForFunction(() => window.tabManager?._initialized);
    return { app, page, pid };
  }
  const rows = () => db.prepare('SELECT profile, pid FROM windows ORDER BY profile').all();
  try {
    folders.forEach(folder => fs.mkdirSync(folder));
    const first = await launch(folders[0]);
    const second = await launch(folders[1]);
    const closed = await launch(folders[2]);
    db = new DatabaseSync(path.join(root, 'workspace-history.sqlite'));
    db.exec('PRAGMA busy_timeout = 5000');
    expect(await first.page.evaluate(() => window.electronAPI.workspace.getRecentWorkspaces())).toEqual([...folders].reverse());
    await closed.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await expect.poll(() => rows().map(row => row.profile)).not.toContain(profiles[2]);
    for (const app of [first.app, second.app]) {
      await app.close();
      apps.delete(app);
    }
    expect(rows().map(row => row.profile)).toEqual(profiles.slice(0, 2).sort());
    fs.symlinkSync(root, path.join(tmp, 'profile-alias'), 'dir');
    const restored = await launch();
    expect(await restored.page.evaluate(() => window.electronAPI.workspace.getWorkingDirectory())).toBe(folders[0]);
    await expect.poll(() => rows().filter(row => row.pid > 0).length).toBe(2);
    const child = rows().find(row => row.profile === profiles[1]);
    expect(child.pid).toBeGreaterThan(0);
    expect(child.pid).not.toBe(restored.pid);
    process.kill(child.pid, 0);
    const recentMenu = await restored.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items
      .find(item => item.label === 'File').submenu.items.find(item => item.label === 'Open Recent Folder')
      .submenu.items.map(item => item.label));
    expect(recentMenu).toEqual([...folders].reverse());
    await restored.app.evaluate(({ Menu }, folder) => Menu.getApplicationMenu().items
      .find(item => item.label === 'File').submenu.items.find(item => item.label === 'Open Recent Folder')
      .submenu.items.find(item => item.label === folder).click(), folders[2]);
    expect(await restored.page.evaluate(() => window.electronAPI.workspace.getWorkingDirectory())).toBe(folders[2]);
    expect(await restored.page.evaluate(() => window.electronAPI.workspace.getRecentWorkspaces())).toContain(folders[2]);
    await restored.app.evaluate(({ Menu }) => {
      const toggle = Menu.getApplicationMenu().items.find(item => item.label === 'File').submenu.items
        .find(item => item.label === 'Restore Workspace Windows on Launch');
      // Electron's menu dispatcher flips checkbox state when it invokes the item.
      toggle.click();
    });
    expect(db.prepare("SELECT value FROM preferences WHERE name = 'restore'").get().value).toBe(0);
    await restored.app.close();
    apps.delete(restored.app);
    fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({ workingDirectory: folders[1] }));
    const single = await launch();
    expect(await single.page.evaluate(() => window.electronAPI.workspace.getWorkingDirectory())).toBe(folders[1]);

  } finally {
    // The second restored workspace is a detached child of the normal launcher.
    for (const row of db ? rows() : []) {
      if (row.pid > 0 && !owned.has(row.pid)) {
        try { process.kill(row.pid, 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
      }
    }
    for (const app of apps) await app.close().catch(() => {});
    db?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
