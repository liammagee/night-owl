const { EventEmitter } = require('events');
const { __testHooks: { loadAndWait } } = require('../../../services/feedSources/xLoggedIn');
describe('feed browser navigation without network access', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  test('a rejected loadURL settles immediately and releases event listeners', async () => {
    const win = new EventEmitter(); win.webContents = new EventEmitter();
    const rejected = Promise.reject(new Error('network unavailable')); rejected.catch(() => {});
    win.loadURL = () => rejected;
    const result = loadAndWait(win, 'https://x.com/home');
    const assertion = expect(result).rejects.toThrow('network unavailable');
    await jest.advanceTimersByTimeAsync(25000);
    await assertion;
    expect(win.webContents.listenerCount('did-finish-load')).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });
  test('subframe failure is ignored but closing the window settles pending navigation', async () => {
    const win = new EventEmitter(); win.webContents = new EventEmitter();
    win.loadURL = () => new Promise(() => {});
    const result = loadAndWait(win, 'https://x.com/home');
    const assertion = expect(result).rejects.toThrow(/closed/);
    win.webContents.emit('did-fail-load', {}, -2, 'iframe failed', 'https://x.com/frame', false);
    win.emit('closed');
    await assertion;
    expect(win.webContents.listenerCount('did-fail-load')).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });
});
