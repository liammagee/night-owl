describe('preview zoom summary work', () => {
  let zoom;
  beforeEach(() => {
    jest.resetModules();
    window.sharedSummaryCache = new Map();
    require('../../../../plugins/techne-markdown-renderer/previewZoom.js');
    zoom = window.previewZoom;
    zoom.isInitialized = true;
    for (const method of ['addScrollNavigation', 'addKeyboardNavigation', 'updateControlsContent', 'generateSummaries', 'loadCachedSummaries']) {
      zoom[method] = jest.fn();
    }
    zoom.extractTextContent = jest.fn(() => 'Hello');
  });
  afterEach(() => { delete window.previewZoom; delete window.sharedSummaryCache; });

  test('stores original markup without extracting text when summaries are unused', async () => {
    await zoom.onPreviewUpdate('note.md', '<p>Hello</p>');
    expect(zoom.originalContent).toBe('<p>Hello</p>');
    expect(zoom.extractTextContent).not.toHaveBeenCalled();
  });

  test('still generates enabled summaries and validates existing cached ones', async () => {
    zoom.isEnabled = true;
    await zoom.onPreviewUpdate('note.md', '<p>Hello</p>');
    expect(zoom.generateSummaries).toHaveBeenCalledWith('Hello');
    zoom.isEnabled = false;
    zoom.summaryCache.set('note.md', {});
    zoom.areCachedSummariesValid = jest.fn(() => true);
    await zoom.onPreviewUpdate('note.md', '<p>Hello</p>');
    expect(zoom.areCachedSummariesValid).toHaveBeenCalledWith('note.md', 'Hello');
    expect(zoom.loadCachedSummaries).toHaveBeenCalledWith('note.md', 'Hello');
  });
});
