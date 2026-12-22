const { test, expect } = process.env.NIGHTOWL_PACKAGED_APP
  ? require('../fixtures/packaged-electron-app') : require('../fixtures/electron-app');

test('source view shows the source and returns by button or Escape', async ({ appPage }) => {
  await appPage.waitForFunction(() => window.monaco?.editor && window.editor?.getModel?.());
  await appPage.evaluate(async () => {
    await window.switchToMode('editor');
    await window.openFileInEditor('/virtual-workspace/source-view.md', '# Source example');
  });
  const enter = appPage.getByRole('button', { name: 'Toggle Source View' });
  await enter.click();
  await expect(appPage.locator('#preview-source')).toBeVisible();
  await expect(appPage.locator('#preview-source')).toHaveText('# Source example');
  await appPage.getByRole('button', {name:'Back to preview', exact:true}).click();
  await expect(appPage.locator('#preview-content h1')).toHaveText('Source example');
  await enter.click();
  await appPage.keyboard.press('Escape');
  await expect(enter).toBeFocused();
  await expect(appPage.locator('#preview-content')).toBeVisible();
});
