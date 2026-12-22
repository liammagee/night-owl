'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test, expect } = process.env.NIGHTOWL_PACKAGED_APP
  ? require('../fixtures/packaged-electron-app') : require('../fixtures/electron-app');

test('nested Markdown and progressive scrolling save an AI sentence as metadata', async ({ appPage, electronApp }) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nightowl-nested-'));
  try {
    const file = path.join(root, 'book.md');
    const source = '---\ntitle: Book\n---\n# Book\n\n![[chapters/one.md]]';
    await fs.mkdir(path.join(root, 'chapters'));
    await fs.writeFile(file, source);
    await fs.writeFile(path.join(root, 'chapters/one.md'), '# Chapter one\n\n![[two.md]]');
    await fs.writeFile(path.join(root, 'chapters/two.md'), '# Child two\n\nNested prose.\n\n![[../book.md]]');
    await electronApp.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    }, root);
    await appPage.waitForFunction(() => Boolean(window.electronAPI?.workspace?.changeWorkingDirectory));
    const result = await appPage.evaluate(() => window.electronAPI.workspace.changeWorkingDirectory());
    expect(result.success).toBe(true);
    await appPage.waitForFunction(() => window.monaco?.editor && window.editor?.getModel?.());
    await appPage.evaluate(async ({ file, source }) => {
      await window.switchToMode('editor');
      const result = await window.openFileInEditor(file, source);
      if (result?.status !== 'committed') throw new Error(JSON.stringify(result));
      window.previewZoom.setAISummaryGenerator(async () => ({
        paragraph: 'The two chapters explain the topic.', sentence: 'Two chapters: one topic.'
      }));
    }, { file, source });
    const preview = appPage.locator('#preview-content');
    await expect(preview.locator('.nested-document .nested-document')).toContainText('Nested prose.');
    await expect(preview.locator('details ul ul a')).toHaveText('two.md');
    await expect(preview).toContainText('Circular document reference');
    const target = await preview.locator('details ul ul a').getAttribute('href');
    await preview.locator('details ul ul a').click();
    await expect(preview.locator(target)).toBeInViewport();
    const banner = appPage.locator('#capability-first-run-guidance button').last();
    if (await banner.isVisible()) await banner.click();
    await appPage.locator('#preview-zoom-enable').check();
    for (const heading of ['Headings', 'Summary', 'Essence']) {
      await expect.poll(() => appPage.evaluate(() => window.previewZoom.scrollCooldown)).toBe(false);
      await preview.evaluate(el => {
        el.scrollTop = 0;
        el.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
      });
      await expect(preview.locator('.zoom-summary h3')).toHaveText(heading);
      if (heading === 'Headings') await expect(preview.locator('li').last()).toHaveText('Child two');
    }
    await appPage.getByRole('button', { name: 'Save summary to metadata' }).click();
    await expect.poll(() => appPage.evaluate(() => window.editor.getValue())).toBe(
      source.replace('title: Book\n','title: Book\nsummary: "Two chapters: one topic."\n')
    );
    await appPage.evaluate(() => window.editor.trigger('test', 'undo', null));
    await expect.poll(() => appPage.evaluate(() => window.editor.getValue())).toBe(source);
    await appPage.locator("#preview-zoom-enable").uncheck();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
