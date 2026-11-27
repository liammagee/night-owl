const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

jest.mock('electron', () => ({
  ipcMain: { handle: jest.fn() },
  clipboard: { read: jest.fn() },
  nativeImage: { createFromBuffer: jest.fn() }
}));

const { ipcMain, clipboard, nativeImage } = require('electron');
const { register } = require('../../../ipc/imageHandlers');

describe('Markdown clipboard images', () => {
  let directory;
  let paste;

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nightowl-paste-test-'));
    register({ appSettings: { workingDirectory: directory } });
    paste = ipcMain.handle.mock.calls.find(([channel]) => channel === 'paste-image-from-clipboard')[1];
  });

  afterEach(() => fs.rm(directory, { recursive: true, force: true }));

  test('saves the PNG representation beside the source Markdown document', async () => {
    const notes = path.join(directory, 'notes');
    await fs.mkdir(notes);
    const bytes = Buffer.from([137, 80, 78, 71]);
    const getType = jest.fn(async () => new Blob([bytes]));
    clipboard.read.mockResolvedValue([{ types: ['text/plain'] }, { types: ['image/png'], getType }]);
    nativeImage.createFromBuffer.mockReturnValue({ isEmpty: () => false });
    const result = await paste({}, { sourceFilePath: path.join(notes, 'draft.md') });
    expect(getType).toHaveBeenCalledWith('image/png');
    expect(result.success).toBe(true);
    expect(result.markdownLink).toBe(`![Image](images/${result.filename})`);
    expect(await fs.readFile(path.join(notes, 'images', result.filename))).toEqual(bytes);
  });

  test('leaves text paste to the editor', async () => {
    clipboard.read.mockResolvedValue([{ types: ['text/plain'] }]);
    expect(await paste({}, {})).toMatchObject({ success: false, error: 'No image found in clipboard' });
    expect(await fs.readdir(directory)).toEqual([]);
  });
});
