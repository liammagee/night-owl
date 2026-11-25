const fs = require('fs');
const path = require('path');
const vm = require('vm');

function instance(file, name, globals) {
    const context = { console, window: {}, ...globals };
    const root = path.join(__dirname, '../../../orchestrator/modules');
    vm.runInNewContext(fs.readFileSync(path.join(root, file), 'utf8'), context);
    return Object.create(context.window[name].prototype);
}

test('word counts follow the active model, edits, Unicode spaces and missed revisions', () => {
    let version = 1, lines = ['first word', 'last'];
    const model = { getVersionId: () => version, getLinesContent: jest.fn(() => lines),
        getLineContent: n => lines[n - 1] };
    let active = model;
    const manager = instance('gamification/GamificationManager.js', 'GamificationManager',
        { editor: { getModel: () => active } });
    expect(manager.getCurrentWordCount()).toBe(3);
    lines[0] = 'first\u00a0new word';
    version++;
    const change = { text: 'new ', range: { startLineNumber: 1, endLineNumber: 1 } };
    expect(manager.getCurrentWordCount({ versionId: version, changes: [change, change] })).toBe(4);
    expect(manager.getCurrentWordCount()).toBe(4);
    expect(model.getLinesContent).toHaveBeenCalledTimes(1);
    lines = ['first', 'second', 'third']; version++;
    expect(manager.getCurrentWordCount({ versionId: version, changes: [{...change, text:'\n'}] })).toBe(3);
    lines[2] = 'third and fourth'; version += 2;
    expect(manager.getCurrentWordCount({ versionId:version, changes:[change] })).toBe(5);
    active = { ...model, getLinesContent: () => ['other'] };
    expect(manager.getCurrentWordCount()).toBe(1);
});

test('companion receives every insertion and checks the active document once per window', () => {
    jest.useFakeTimers();
    try {
        const host = { currentFilePath:'a.md', editor: { getModel: () => model } };
        const model = {};
        const manager = instance('ai-companion/AICompanionManager.js','AICompanionManager',
            { window:host, setTimeout, clearTimeout });
        manager.contextManager = { updateTypingBuffer:jest.fn(), updateAnalysisBuffer:jest.fn(),
            isLikelyFileLoadingContent:()=>false, resetBuffers:jest.fn() };
        manager.checkWritingForAnalysis = jest.fn();
        manager.processNewWriting('a');
        jest.advanceTimersByTime(1000);
        manager.processNewWriting('b');
        expect(manager.checkWritingForAnalysis).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1000);
        expect(manager.contextManager.updateAnalysisBuffer.mock.calls).toEqual([['a'],['b']]);
        expect(manager.checkWritingForAnalysis).toHaveBeenCalledTimes(1);
        manager.processNewWriting('c');
        host.currentFilePath = 'b.md';
        jest.advanceTimersByTime(2000);
        manager.processNewWriting('d');
        manager.clearAllBuffers();
        jest.advanceTimersByTime(2000);
        expect(manager.checkWritingForAnalysis).toHaveBeenCalledTimes(1);
    } finally { jest.useRealTimers(); }
});
