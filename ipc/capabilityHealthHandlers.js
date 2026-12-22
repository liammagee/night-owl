'use strict';

const { ipcMain } = require('electron');
const { collectCapabilityHealth } = require('../services/capabilityHealth');
const { findDoclingRuntime, installDoclingRuntime } = require('../services/doclingRuntime');
const { createDebugLogger } = require('./logging');

const debug = createDebugLogger('CapabilityHealthHandlers');

function register(dependencies = {}) {
  const probeDocling = dependencies.findDoclingRuntime || findDoclingRuntime;
  const installDocling = dependencies.installDoclingRuntime || installDoclingRuntime;
  let installInFlight = null;


  ipcMain.handle('capability-health-check', async (_event, browserSpeech) => {
    try {
      return await collectCapabilityHealth({
        tutorBridge: dependencies.tutorBridge,
        env: process.env,
        browserSpeech: browserSpeech === true,
        tutorStub: {
          configuredPath: dependencies.appSettings?.ai?.tutorStub?.repositoryPath,
          workingDirectory: dependencies.getCurrentWorkingDirectory?.() || dependencies.appSettings?.workingDirectory,
          appPath: dependencies.app?.getAppPath?.(),
          env: process.env
        },
        doclingProbe: () => probeDocling({
          userDataPath: dependencies.userDataPath,
          resourcesPath: process.resourcesPath,
          env: process.env
        })
      });
    } catch (error) {
      return {
        success: false,
        error: error.message,
        capabilities: []
      };
    }
  });
  ipcMain.handle('capability-health-install', async (_event, request = {}) => {
    if (request.toolId !== 'docling') return { success: false, error: 'Unsupported capability installer.' };
    if (!dependencies.userDataPath) return { success: false, error: 'The NightOwl user data directory is unavailable.' };
    if (installInFlight) return installInFlight;
    installInFlight = installDocling({
      userDataPath: dependencies.userDataPath,
      env: process.env
    }).catch(error => ({ success: false, error: error.message })).finally(() => { installInFlight = null; });
    return installInFlight;
  });
  debug('Registered capability health handler');
}

module.exports = { register };
