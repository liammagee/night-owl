'use strict';

const { ipcMain } = require('electron');

function register({ defaultSettings, appSettings } = {}) {
  ipcMain.handle('tts-get-settings', async () => {
    const defaults = defaultSettings?.tts || {};
    const saved = appSettings?.tts || {};
    const settings = Object.fromEntries(Object.keys(defaults).map(key => [key, saved[key] ?? defaults[key]]));
    settings.webSpeech = { ...defaults.webSpeech, ...saved.webSpeech };
    return { success: true, settings };
  });
  ipcMain.handle('tts-test', async () => ({ success: true, message: 'TTS handlers are working' }));
}

module.exports = { register };
