test('returns browser speech preferences for an existing profile', async () => {
  const { ipcMain } = require('electron');
  require('../../../ipc/ttsHandlers').register({
    defaultSettings: { tts: { enabled: false, webSpeech: { rate: 1, volume: 1 } } },
    appSettings: { tts: { enabled: true, provider: 'retired', webSpeech: { volume: 0 } } }
  });
  const handler = ipcMain.handle.mock.calls.find(([name]) => name === 'tts-get-settings')[1];
  expect(await handler()).toEqual({ success: true, settings: { enabled: true, webSpeech: { rate: 1, volume: 0 } } });
});
