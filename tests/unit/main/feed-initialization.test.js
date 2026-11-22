const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const flush = async () => { for (let i = 0; i < 15; i++) await Promise.resolve(); };
describe('feed initialization and scoring ownership', () => {
  let api, store, credentials, pending, ipcMain, bridge;
  const handler = (ipc, channel) => ipc.handle.mock.calls.find(([name]) => name === channel)[1];
  beforeEach(() => {
    jest.resetModules(); jest.useFakeTimers();
    pending = deferred();
    store = { initialize: jest.fn(() => pending.promise), listSources: jest.fn(async () => []), listUnscored: jest.fn(async () => [{ id: 7, title: 'Paper' }]), setRelevance: jest.fn(async () => {}), close: jest.fn() };
    credentials = { initialize: jest.fn(async () => {}) };
    jest.doMock('../../../services/feedStore', () => ({ FeedStore: jest.fn(() => store), getFeedStore: () => store }));
    jest.doMock('../../../services/credentialStore', () => ({ CredentialStore: jest.fn(() => credentials), getCredentialStore: () => credentials }));
    jest.doMock('../../../services/citationService', () => jest.fn(() => ({ initialize: jest.fn(async () => {}), close: jest.fn() })));
    ({ ipcMain } = require('electron')); ipcMain.handle.mockClear();
    api = require('../../../ipc/feedHandlers');
    bridge = { getAvailableProviders: () => ['mock'], sendMessage: jest.fn(async () => '[{"id":7,"score":8},{"id":99,"score":10}]') };
    api.register({ userDataPath: '/mock', getCurrentFilePath: () => '/mock/draft.md', tutorBridge: bridge });
  });
  afterEach(() => { api.cleanup(); jest.restoreAllMocks(); jest.useRealTimers(); });
  test('an early IPC request waits for the shared initialization', async () => {
    const result = handler(ipcMain, 'feed:list-sources')(); await flush();
    expect(store.listSources).not.toHaveBeenCalled();
    pending.resolve(); await result;
    expect(store.initialize).toHaveBeenCalledTimes(1);
    expect(store.listSources).toHaveBeenCalledTimes(1);
  });
  test('cleanup during initialization prevents the next service from opening', async () => {
    api.cleanup(); pending.resolve(); await flush();
    expect(credentials.initialize).not.toHaveBeenCalled();
    expect(api.getDiagnostics().active).toBe(0);
  });
  test('concurrent scoring sends once and accepts only requested item IDs', async () => {
    pending.resolve(); await handler(ipcMain, 'feed:list-sources')();
    jest.spyOn(require('fs').promises, 'readFile').mockResolvedValue('Draft');
    const score = handler(ipcMain, 'feed:score-now');
    await Promise.all([score(), score()]);
    expect(bridge.sendMessage).toHaveBeenCalledTimes(1);
    expect(store.setRelevance.mock.calls.map(([id]) => id)).toEqual([7]);
  });
  test('late model completion after cleanup cannot persist relevance', async () => {
    pending.resolve(); await handler(ipcMain, 'feed:list-sources')();
    jest.spyOn(require('fs').promises, 'readFile').mockResolvedValue('Draft');
    const reply = deferred(); bridge.sendMessage.mockReturnValue(reply.promise);
    const result = handler(ipcMain, 'feed:score-now')(); await flush();
    api.cleanup(); api.__testHooks.setStore(store);
    reply.resolve('[{"id":7,"score":8}]'); await result;
    expect(store.setRelevance).not.toHaveBeenCalled();
  });
});
