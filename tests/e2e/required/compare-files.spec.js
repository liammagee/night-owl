'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect } = process.env.NIGHTOWL_PACKAGED_APP
  ? require('../fixtures/packaged-electron-app') : require('../fixtures/electron-app');

test('compare two files from the tree with the current editor text', async ({ appPage }) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nightowl-compare-'));
  try {
    const left = path.join(root, 'first.md');
    const right = path.join(root, 'second.md');
    await fs.writeFile(left, 'On disk.');
    await fs.writeFile(right, 'Second file.');
    await appPage.waitForFunction(() => window.monaco?.editor && window.editor?.getModel?.());
    await appPage.evaluate(async ({ left, right }) => {
      await window.switchToMode('editor');
      await window.openFileInEditor(left, 'On disk.');
      window.editor.setValue('Local edit.');
      const tree = document.createElement('aside');
      tree.style.cssText = 'position:fixed;inset:80px auto auto 16px;background:white;z-index:9000;width:180px';
      document.body.append(tree);
      for (const file of [left, right]) {
        window.renderFileTreeNode({ name: file.split('/').pop(), path: file, type: 'file' }, tree, 0);
      }
    }, { left, right });
    const first = appPage.locator('.file-tree-item.file').filter({ hasText: 'first.md' }).first();
    const second = appPage.locator('.file-tree-item.file').filter({ hasText: 'second.md' }).first();
    await first.click({ button: 'right' });
    await appPage.getByText('Select for Compare', { exact: true }).click();
    await second.click({ button: 'right' });
    await appPage.getByText('Compare with first.md', { exact: true }).click();
    const overlay = appPage.locator('#git-diff-overlay');
    await expect(overlay).toBeVisible();
    const texts = await overlay.evaluate(el => el._models.map(m => m.getValue()));
    expect(texts).toEqual(['Local edit.', 'Second file.']);
    await overlay.getByLabel('Inline').check();
    await appPage.keyboard.press('Escape');
    await expect(overlay).toHaveCount(0);
    await first.click({ modifiers: ['Meta'] });
    await second.click({ button: 'right' });
    await appPage.getByText('Compare Selected Files', { exact: true }).click();
    await expect(overlay).toBeVisible();
    await overlay.locator("#git-diff-close").click();
    await expect(overlay).toHaveCount(0);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('merge selected differences into the right editor and undo the merge', async ({ appPage }) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nightowl-merge-'));
  const left = path.join(root, 'source.md');
  const right = path.join(root, 'destination.md');
  const middle = Array.from({ length: 15 }, (_, i) => 'Shared ' + i).join('\n');
  const original = 'First line\n' + middle + '\nSource ending';
  const destination = middle + '\nExtra line\nDestination ending';
  try {
    await fs.writeFile(left, original);
    await fs.writeFile(right, destination);
    await appPage.waitForFunction(() => window.monaco?.editor && window.editor?.getModel?.());
    const compare = () => appPage.evaluate(([a, b]) =>
      window.handleFileContextMenuAction('compare-files', b, false, null, { paths: [a, b] }), [left, right]);
    await compare();
    const modal = appPage.locator('#git-diff-overlay');
    const select = modal.getByLabel('Difference to merge');
    const take = modal.getByRole('button', {name: 'Take left change'});
    const apply = modal.getByRole('button', {name: 'Apply to destination.md'});
    await expect(select.locator('option')).toHaveCount(2);
    await take.click();
    await expect(select.locator('option')).toHaveCount(1);
    await expect(apply).toBeEnabled();
    expect(await fs.readFile(right, 'utf8')).toBe(destination);
    await apply.click();
    await expect(modal).toHaveCount(0);
    const merged = 'First line\n' + destination;
    await expect.poll(() => appPage.evaluate(() => window.editor.getValue())).toBe(merged);
    await appPage.evaluate(() => window.editor.trigger('test', 'undo', null));
    await expect.poll(() => appPage.evaluate(() => window.editor.getValue())).toBe(destination);
    await compare();
    await expect(take).toBeEnabled();
    await select.selectOption('1');
    await take.click();
    await appPage.evaluate(() => window.editor.setValue('Newer destination edit'));
    await apply.click();
    await expect(modal.getByRole('status')).toContainText('destination has changed');
    expect(await appPage.evaluate(() => window.editor.getValue())).toBe('Newer destination edit');
    expect(await fs.readFile(left, 'utf8')).toBe(original);
    await modal.locator('#git-diff-close').click();
  } finally {
    await fs.rm(root, {recursive: true, force: true});
  }
});

test('merge handles deletions, empty files and whitespace changes in inline view', async ({ appPage }) => {
  await appPage.waitForFunction(() => window.monaco?.editor && window.gitPanel?.openDiffModal);
  const modal = appPage.locator('#git-diff-overlay');
  for (const [left, right] of [
    ['keep', 'remove\nkeep'], ['keep', 'keep\nremove'], ['', 'remove'],
    ['new\n', ''], ['keep  \r\n', 'keep\r\n']
  ]) {
    await appPage.evaluate(([left, right]) => {
      window.gitPanel.openDiffModal('right.txt', left, right, 'left.txt', (expected, merged) => {
        window.__mergeResult = { expected, merged };
      });
    }, [left, right]);
    await modal.getByLabel('Inline').check();
    const take = modal.getByRole('button', {name: 'Take left change'});
    await take.click();
    await modal.getByRole('button', {name: 'Apply to right.txt'}).click();
    await expect(modal).toHaveCount(0);
    expect(await appPage.evaluate(() => window.__mergeResult)).toEqual({expected: right, merged: left});
  }
});

test('Solarized Dark gives the comparison and dialog controls dark surfaces', async ({ appPage }) => {
  await appPage.waitForFunction(() => window.monaco?.editor && window.editor?.getModel?.());
  await appPage.evaluate(() => window.switchToMode('editor'));
  await appPage.evaluate(() => {
    window.gitPanel.openDiffModal('second.md', '# First', '# Second', 'first.md', async () => {});
  });
  const overlay = appPage.locator('#git-diff-overlay');
  await expect(overlay).toBeVisible();
  await appPage.evaluate(() => window.techneThemeManager.applyTheme('solarized-dark'));
  await expect(appPage.locator('body')).toHaveAttribute('data-techne-theme', 'solarized-dark');
  await expect(overlay.locator('.git-diff-header').first()).toHaveCSS('background-color', 'rgb(7, 54, 66)');
  await expect(overlay.locator('.git-diff-header').first()).toHaveCSS('color', 'rgb(225, 238, 238)');
  await expect(overlay.locator('select')).toHaveCSS('background-color', 'rgb(0, 43, 54)');
  await expect(appPage.locator('#folder-name-input')).toHaveCSS('background-color', 'rgb(0, 43, 54)');
  await overlay.locator('[data-take-left]').click();
  await expect(overlay.locator('[data-apply-merge]')).toBeEnabled();
});
