/** @jest-environment node */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openWorkspaceHistory } = require('../../../services/workspaceHistory');

test('imports legacy recent folders across profiles without restoring historical windows', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nightowl-history-'));
  try {
    const profile = path.join(root, 'workspace-profiles', 'old-profile');
    fs.mkdirSync(profile, { recursive: true });
    const shared = path.join(root, 'shared');
    const older = path.join(root, 'older');
    const current = path.join(root, 'current');
    fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({
      recents: { workspaces: [older, { path: shared, lastOpened: '2020-01-01' }] }
    }));
    fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({
      workingDirectory: current, recents: { workspaces: [{ path: shared, lastOpened: '2021-01-01' }] }
    }));
    fs.utimesSync(path.join(root, 'settings.json'), new Date('2022-01-01'), new Date('2022-01-01'));
    fs.utimesSync(path.join(profile, 'settings.json'), new Date('2023-01-01'), new Date('2023-01-01'));
    const history = openWorkspaceHistory(root);
    expect(history.recent(5)).toEqual([current, older, shared]);
    expect(history.restorable()).toEqual([]);
    history.remember(shared);
    expect(history.recent(2)).toEqual([shared, current]);
    history.restoreEnabled = false;
    const next = openWorkspaceHistory(root);
    expect(next.restoreEnabled).toBe(false);
    expect(next.recent(5)).toEqual([shared, current, older]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
