describe('file-tree-state', () => {
  beforeEach(() => {
    jest.resetModules();
    document.body.innerHTML = '';
    delete window.NightOwlFileTreeState;
    delete window.setActiveTreeFolder;
    delete window.selectedFolderPath;
    require('../../../orchestrator/modules/file-tree-state.js');
  });

  test('expands only ancestors inside matching workspace roots', () => {
    const { expandFileAncestors } = window.NightOwlFileTreeState;
    const expanded = new Set(['/first/manual']);
    const files = ['/first/nested/a.md', '/second/notes/deep/b.md', '/first-other/file.md', 'untitled:1'];
    expect(expandFileAncestors(files, ['/first', '/second'], expanded)).toBe(true);
    expect([...expanded]).toEqual(['/first/manual', '/first', '/first/nested', '/second', '/second/notes', '/second/notes/deep']);
    expect(expandFileAncestors(files, ['/first', '/second'], expanded)).toBe(false);
  });

  test('uses native tree paths for Windows folders and drive roots', () => {
    const expanded = new Set();
    window.NightOwlFileTreeState.expandFileAncestors(['c:/notes/deep/a.md'], ['C:\\'], expanded);
    expect([...expanded]).toEqual(['C:\\', 'C:\\notes', 'C:\\notes\\deep']);
  });

  test('tracks active folder and updates tree highlight', () => {
    document.body.innerHTML = `
      <div class="file-tree-item folder" data-path="/workspace/a"></div>
      <div class="file-tree-item folder folder-active" data-path="/workspace/b"></div>
    `;

    window.NightOwlFileTreeState.setActiveTreeFolder('/workspace/a');

    expect(window.selectedFolderPath).toBe('/workspace/a');
    expect(document.querySelector('[data-path="/workspace/a"]').classList.contains('folder-active')).toBe(true);
    expect(document.querySelector('[data-path="/workspace/b"]').classList.contains('folder-active')).toBe(false);
  });

  test('announces active-folder changes for toolbar actions', () => {
    const listener = jest.fn();
    window.addEventListener('nightowl:active-folder-changed', listener, { once: true });

    window.NightOwlFileTreeState.setActiveTreeFolder('/workspace/a');

    expect(listener).toHaveBeenCalledWith(expect.objectContaining({
      detail: { folderPath: '/workspace/a' }
    }));
  });

  test('normalizes cut and copy clipboard state', () => {
    window.NightOwlFileTreeState.setClipboard({
      filePath: '/workspace/a.md',
      filePaths: ['/workspace/a.md', '/workspace/b.md'],
      operation: 'cut'
    });

    expect(window.NightOwlFileTreeState.hasClipboardItems()).toBe(true);
    expect(window.NightOwlFileTreeState.getClipboardPaths()).toEqual([
      '/workspace/a.md',
      '/workspace/b.md'
    ]);
    expect(window.NightOwlFileTreeState.describeClipboard()).toBe('2 files');
    expect(window.NightOwlFileTreeState.getClipboard().operation).toBe('cut');

    window.NightOwlFileTreeState.clearClipboard();

    expect(window.NightOwlFileTreeState.hasClipboardItems()).toBe(false);
    expect(window.NightOwlFileTreeState.getClipboardPaths()).toEqual([]);
  });
});
