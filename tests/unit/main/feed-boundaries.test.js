const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
describe('feed asynchronous boundaries', () => {
  let api, adapter, tabs, store;
  beforeEach(() => {
    jest.resetModules();
    adapter = { fetch: jest.fn(async () => ({ items: [] })) };
    tabs = { fetch: jest.fn(async () => ({ items: [] })) };
    jest.doMock('../../../services/feedSources/arxiv', () => adapter);
    jest.doMock('../../../services/feedSources/chromeTabs', () => tabs);
    api = require('../../../ipc/feedHandlers');
    store = { listSources: jest.fn(async () => []), insertItems: jest.fn(async () => ({ inserted: 0 })), recordSourceFetch: jest.fn(async () => {}), close: jest.fn() };
    api.__testHooks.setStore(store);
  });
  afterEach(() => api.cleanup());
  test('automatic polling never reads browser tabs, including never-fetched sources', async () => {
    store.listSources.mockResolvedValue([{ id: 'tabs', type: 'chromeTabs', enabled: true, lastFetchedAt: null }]);
    await api.__testHooks.pollDueSources();
    expect(tabs.fetch).not.toHaveBeenCalled();
  });
  test('overlapping refreshes share one fetch and insert per source', async () => {
    const pending = deferred(); adapter.fetch.mockReturnValue(pending.promise);
    const source = { id: 'papers', type: 'arxiv' };
    const a = api.__testHooks.pollSource(source), b = api.__testHooks.pollSource(source);
    await Promise.resolve(); await Promise.resolve();
    expect(adapter.fetch).toHaveBeenCalledTimes(1);
    pending.resolve({ items: [{ id: 'one' }] });
    await Promise.all([a, b]);
    expect(store.insertItems).toHaveBeenCalledTimes(1);
  });
  test('a fetch finishing after cleanup cannot write into a replacement store', async () => {
    const pending = deferred(); adapter.fetch.mockReturnValue(pending.promise);
    const running = api.__testHooks.pollSource({ id: 'papers', type: 'arxiv' });
    await Promise.resolve(); await Promise.resolve();
    api.cleanup();
    const replacement = { ...store, insertItems: jest.fn(), recordSourceFetch: jest.fn() };
    api.__testHooks.setStore(replacement);
    pending.resolve({ items: [{ id: 'old' }] });
    await running;
    expect(replacement.insertItems).not.toHaveBeenCalled();
    expect(store.insertItems).not.toHaveBeenCalled();
    expect(replacement.recordSourceFetch).not.toHaveBeenCalled();
  });
});
