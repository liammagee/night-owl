jest.mock('child_process', () => ({ execFile: jest.fn() }));
const { execFile } = require('child_process');
const { readChromeTabs } = require('../../../services/chromeTabs');
test('browser names containing AppleScript source are rejected before execution', async () => {
  execFile.mockImplementation((_command, _args, _opts, callback) => callback(null, '', ''));
  await expect(readChromeTabs({ appName: 'Chrome"\nend tell\ndo shell script "echo injected"\n--' })).rejects.toThrow(/application name/i);
  expect(execFile).not.toHaveBeenCalled();
});
