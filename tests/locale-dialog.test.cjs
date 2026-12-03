const assert = require('node:assert/strict');
const test = require('node:test');
const { localizeDialog, setLauncherLanguage } = require('../electron/locale.cjs');

test('localizes native dialog labels and leaves paths and other options untouched', async () => {
  const calls = [];
  const original = {
    showSaveDialog(window, options) {
      assert.equal(this, original);
      calls.push({ window, options });
      return Promise.resolve({ canceled: true });
    },
    showErrorBox(title, message) {
      assert.equal(this, original);
      return [title, message];
    },
  };
  setLauncherLanguage('bad-input');
  const dialog = localizeDialog(original);
  const window = { id: 1 };
  const path = 'C:\\Test\\Mondes et fichiers\\abc.exe';
  const options = {
    title: 'Enregistrer la mise à jour LuminaMC',
    defaultPath: path,
    properties: ['showOverwriteConfirmation'],
    filters: [{ name: 'Installateur Windows', extensions: ['exe'] }],
  };
  assert.deepEqual(await dialog.showSaveDialog(window, options), { canceled: true });
  assert.deepEqual(calls[0], { window, options });
  try {
    setLauncherLanguage('en');
    await dialog.showSaveDialog(window, options);
    assert.deepEqual(calls[1], { window, options: {
      ...options,
      title: 'Save the LuminaMC Update',
      filters: [{ name: 'Windows Installer', extensions: ['exe'] }],
    } });
    assert.equal(options.title, 'Enregistrer la mise à jour LuminaMC');
    assert.equal(options.filters[0].name, 'Installateur Windows');
    assert.deepEqual(dialog.showErrorBox('Native', 'Diagnostic at ' + path), ['Native', 'Diagnostic at ' + path]);
  } finally {
    setLauncherLanguage('fr');
  }
});
